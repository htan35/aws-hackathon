"""Smoke tests for Phase 2 Lambda handlers using in-memory DDB, S3, and SFN fakes."""
from __future__ import annotations

import json
import re
from copy import deepcopy
from typing import Any

import pytest

from functions import (
    create_plan,
    finalize,
    get_plan,
    get_run,
    list_versions,
    manual_move,
    mark_terminal,
    solver_worker,
    start_solve,
    toggle_pin,
    validate,
)


class FakeClientError(Exception):
    def __init__(self, code: str, message: str = "ConditionalCheckFailedException"):
        super().__init__(message)
        self.response = {"Error": {"Code": code, "Message": message}}


class InMemoryStore:
    def __init__(self) -> None:
        self.ddb: dict[tuple[str, str], dict[str, Any]] = {}
        self.s3: dict[str, bytes] = {}
        self.sfn_calls: list[dict[str, Any]] = []
        self.sfn_should_fail: bool = False

    def put_item(self, table_name: str, item: dict) -> None:
        self.ddb[(item["PK"], item["SK"])] = deepcopy(item)

    def get_item(self, table_name: str, key: dict) -> dict | None:
        item = self.ddb.get((key["PK"], key["SK"]))
        return deepcopy(item) if item is not None else None

    def update_item(
        self,
        table_name: str,
        key: dict,
        update_expression: str,
        expr_attr_values: dict,
        expr_attr_names: dict | None = None,
        condition_expression: str | None = None,
    ) -> dict:
        pk, sk = key["PK"], key["SK"]
        item = self.ddb.get((pk, sk))

        if condition_expression:
            if item is None:
                raise FakeClientError("ConditionalCheckFailedException")
            if "activeVersion = :expected" in condition_expression:
                if item.get("activeVersion") != expr_attr_values.get(":expected"):
                    raise FakeClientError("ConditionalCheckFailedException")
            if "isSolving = :false" in condition_expression:
                if "lockExpiresAt < :now" in condition_expression:
                    is_solving = item.get("isSolving", False)
                    lock_exp = item.get("lockExpiresAt")
                    now_val = expr_attr_values.get(":now", 0)
                    if is_solving and lock_exp is not None and lock_exp >= now_val:
                        raise FakeClientError("ConditionalCheckFailedException")
                else:
                    if item.get("isSolving") is not False:
                        raise FakeClientError("ConditionalCheckFailedException")
            if "activeRunId = :runId" in condition_expression:
                if item.get("activeRunId") != expr_attr_values.get(":runId"):
                    raise FakeClientError("ConditionalCheckFailedException")

        if item is None:
            item = {"PK": pk, "SK": sk}
        else:
            item = deepcopy(item)

        names = expr_attr_names or {}
        expr = update_expression.strip()
        assert expr.startswith("SET ")
        for assign in expr[4:].split(","):
            lhs, rhs = [part.strip() for part in assign.split("=", 1)]
            attr_name = names.get(lhs, lhs)
            item[attr_name] = deepcopy(expr_attr_values[rhs])

        self.ddb[(pk, sk)] = item
        return deepcopy(item)

    def query_items(
        self,
        table_name: str,
        key_condition_expression: Any,
        expr_attr_values: dict,
        scan_forward: bool = True,
        limit: int | None = None,
    ) -> list[dict]:
        pk = expr_attr_values[":pk"]
        prefix = expr_attr_values[":prefix"]
        rows = [
            deepcopy(v)
            for (ipk, isk), v in self.ddb.items()
            if ipk == pk and isk.startswith(prefix)
        ]
        rows.sort(key=lambda r: r["SK"], reverse=not scan_forward)
        if limit:
            rows = rows[:limit]
        return rows

    def put_json(self, bucket: str, key: str, obj: Any) -> str:
        self.s3[key] = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        return key

    def get_json(self, bucket: str, key: str) -> Any:
        return json.loads(self.s3[key].decode("utf-8"))

    def start_execution(self, stateMachineArn: str, name: str, input: str) -> dict[str, str]:
        if self.sfn_should_fail:
            raise RuntimeError("SFN unavailable")
        self.sfn_calls.append({"stateMachineArn": stateMachineArn, "name": name, "input": json.loads(input)})
        return {"executionArn": f"arn:aws:states:ap-south-1:123456789012:execution:Shaadi:{name}"}


@pytest.fixture()
def fake_aws(monkeypatch: pytest.MonkeyPatch) -> InMemoryStore:
    store = InMemoryStore()
    monkeypatch.setenv("TABLE_NAME", "ShaadiPlans")
    monkeypatch.setenv("BUCKET_NAME", "shaadi-artifacts")
    monkeypatch.setenv("STATE_MACHINE_ARN", "arn:aws:states:ap-south-1:123456789012:stateMachine:Shaadi")

    for mod in (create_plan, get_plan, start_solve, manual_move, toggle_pin, get_run, list_versions,
                validate, solver_worker, finalize, mark_terminal):
        for fn_name in ("put_item", "get_item", "update_item", "query_items", "put_json", "get_json"):
            if hasattr(mod, fn_name):
                monkeypatch.setattr(mod, fn_name, getattr(store, fn_name))
        if hasattr(mod, "ClientError"):
            monkeypatch.setattr(mod, "ClientError", FakeClientError)

    class _FakeSfn:
        def start_execution(self, **kwargs: Any) -> dict[str, str]:
            return store.start_execution(**kwargs)

    monkeypatch.setattr(start_solve, "_sfn_client", lambda: _FakeSfn())
    return store


def test_full_solve_lifecycle_with_one_failed_worker(fake_aws: InMemoryStore) -> None:
    # 1. Create plan
    res = create_plan.handler({"body": "{}"}, None)
    assert res["statusCode"] == 201
    created = json.loads(res["body"])
    plan_id = created["planId"]
    assert created["version"] == 1
    assert len(created["snapshot"]["guests"]) == 400

    # 2. Start solve
    s_res = start_solve.handler(
        {
            "pathParameters": {"planId": plan_id},
            "body": json.dumps({"mode": "initial", "expectedVersion": 1}),
        },
        None,
    )
    assert s_res["statusCode"] == 202
    s_body = json.loads(s_res["body"])
    run_id = s_body["runId"]
    assert s_body["nextVersion"] == 2
    assert len(fake_aws.sfn_calls) == 1

    # Concurrent solve blocked by optimistic lock -> 409
    s_conflict = start_solve.handler(
        {
            "pathParameters": {"planId": plan_id},
            "body": json.dumps({"mode": "initial", "expectedVersion": 1}),
        },
        None,
    )
    assert s_conflict["statusCode"] == 409

    # 3. Validate
    sfn_input = fake_aws.sfn_calls[0]["input"]
    val_out = validate.handler(sfn_input, None)
    assert val_out == {"feasible": True, "reason": "OK", "deficits": {}}

    # 4. Solver worker (SA multineighborhood)
    w0 = solver_worker.handler(
        {
            **sfn_input,
            "workerId": "sa_multineighborhood_a",
            "workerIndex": 1,
            "strategy": "sa_multineighborhood",
            "seed": 42,
            "timeBudgetS": 1.5,
        },
        None,
    )
    assert w0["status"] == "COMPLETED"
    assert w0["hardViolations"] == 0
    assert len(json.dumps(w0)) < 1024

    # Simulate 1 failed worker + 1 completed worker in ParallelSolver output
    w1_failed = {
        "workerId": "greedy_warmth",
        "workerIndex": 0,
        "strategy": "greedy_warmth_first",
        "status": "FAILED",
        "error": "States.Timeout",
    }

    # 5. Finalize
    fin_out = finalize.handler({**sfn_input, "workerResults": [w0, w1_failed]}, None)
    assert fin_out["status"] == "COMPLETED"
    assert fin_out["version"] == 2
    assert fin_out["winningWorkerId"] == "sa_multineighborhood_a"

    meta = fake_aws.get_item("ShaadiPlans", {"PK": f"PLAN#{plan_id}", "SK": "META"})
    assert meta["activeVersion"] == 2
    assert meta["isSolving"] is False

    # 6. Get run & list versions & get plan
    r_res = get_run.handler({"pathParameters": {"runId": run_id}}, None)
    assert r_res["statusCode"] == 200
    r_body = json.loads(r_res["body"])
    assert r_body["status"] == "COMPLETED"
    assert "diff" in r_body

    v_res = list_versions.handler({"pathParameters": {"planId": plan_id}}, None)
    assert v_res["statusCode"] == 200
    assert [v["version"] for v in json.loads(v_res["body"])["versions"]] == [1, 2]

    p_res = get_plan.handler({"pathParameters": {"planId": plan_id}}, None)
    assert p_res["statusCode"] == 200
    assert json.loads(p_res["body"])["version"] == 2


def test_finalize_all_workers_failed_releases_lock(fake_aws: InMemoryStore) -> None:
    created = json.loads(create_plan.handler({"body": "{}"}, None)["body"])
    plan_id = created["planId"]
    s_body = json.loads(
        start_solve.handler(
            {"pathParameters": {"planId": plan_id}, "body": json.dumps({"mode": "initial", "expectedVersion": 1})},
            None,
        )["body"]
    )
    sfn_input = fake_aws.sfn_calls[0]["input"]
    fin_out = finalize.handler(
        {**sfn_input, "workerResults": [{"workerId": "w0", "status": "FAILED"}]},
        None,
    )
    assert fin_out["status"] == "FAILED"
    meta = fake_aws.get_item("ShaadiPlans", {"PK": f"PLAN#{plan_id}", "SK": "META"})
    assert meta["isSolving"] is False
    run = fake_aws.get_item("ShaadiPlans", {"PK": f"RUN#{s_body['runId']}", "SK": "STATUS"})
    assert run["status"] == "FAILED"


def test_mark_terminal_and_sfn_start_failure_release_lock(fake_aws: InMemoryStore) -> None:
    created = json.loads(create_plan.handler({"body": "{}"}, None)["body"])
    plan_id = created["planId"]

    # Case A: start_solve SFN failure releases lock
    fake_aws.sfn_should_fail = True
    err_res = start_solve.handler(
        {"pathParameters": {"planId": plan_id}, "body": json.dumps({"mode": "initial", "expectedVersion": 1})},
        None,
    )
    assert err_res["statusCode"] == 500
    meta = fake_aws.get_item("ShaadiPlans", {"PK": f"PLAN#{plan_id}", "SK": "META"})
    assert meta["isSolving"] is False

    # Case B: mark_terminal marks INFEASIBLE and clears lock
    fake_aws.sfn_should_fail = False
    s_body = json.loads(
        start_solve.handler(
            {"pathParameters": {"planId": plan_id}, "body": json.dumps({"mode": "initial", "expectedVersion": 1})},
            None,
        )["body"]
    )
    term_out = mark_terminal.handler(
        {
            "planId": plan_id,
            "runId": s_body["runId"],
            "terminalStatus": "INFEASIBLE",
            "reason": "Too many wheelchairs",
            "deficits": {"wheelchairDeficit": 4},
        },
        None,
    )
    assert term_out["status"] == "INFEASIBLE"
    meta = fake_aws.get_item("ShaadiPlans", {"PK": f"PLAN#{plan_id}", "SK": "META"})
    assert meta["isSolving"] is False


def test_validate_infeasible_returns_deficits(fake_aws: InMemoryStore) -> None:
    created = json.loads(create_plan.handler({"body": "{}"}, None)["body"])
    snap = created["snapshot"]
    for g in snap["guests"][:30]:
        g["age_group"] = "adult"
        g["wheelchair"] = True
    fake_aws.put_json("shaadi-artifacts", "plans/test/infeasible.json", snap)
    out = validate.handler({"inputKey": "plans/test/infeasible.json"}, None)
    assert out["feasible"] is False
    assert out["deficits"]["wheelchairDeficit"] > 0


def test_manual_move_and_pin_guardrails(fake_aws: InMemoryStore) -> None:
    created = json.loads(create_plan.handler({"body": "{}"}, None)["body"])
    plan_id = created["planId"]
    start_solve.handler(
        {"pathParameters": {"planId": plan_id}, "body": json.dumps({"mode": "initial", "expectedVersion": 1})},
        None,
    )
    sfn_input = fake_aws.sfn_calls[0]["input"]
    w0 = solver_worker.handler(
        {
            **sfn_input,
            "workerId": "greedy_warmth",
            "workerIndex": 0,
            "strategy": "greedy_warmth_first",
            "seed": 11,
            "timeBudgetS": 1.0,
        },
        None,
    )
    finalize.handler({**sfn_input, "workerResults": [w0]}, None)

    plan_v2 = json.loads(get_plan.handler({"pathParameters": {"planId": plan_id}}, None)["body"])["snapshot"]
    assignment = plan_v2["previousAssignment"]
    # Find a rival pair
    rival_a = next(g for g in plan_v2["guests"] if g.get("conflict_ids"))
    rival_b_id = rival_a["conflict_ids"][0]
    table_a = assignment[rival_a["id"]]
    table_b = assignment[rival_b_id]

    # Pin table_b -> manual move into pinned table must return 409
    pin_res = toggle_pin.handler(
        {"pathParameters": {"planId": plan_id}, "body": json.dumps({"tableId": table_b, "pinned": True})},
        None,
    )
    assert pin_res["statusCode"] == 200
    blocked_res = manual_move.handler(
        {
            "pathParameters": {"planId": plan_id},
            "body": json.dumps({"expectedVersion": 2, "guestId": rival_a["id"], "targetTableId": table_b}),
        },
        None,
    )
    assert blocked_res["statusCode"] == 409

    # Unpin table_b -> move rival_a onto table_b to trigger pulsing red sightline
    toggle_pin.handler(
        {"pathParameters": {"planId": plan_id}, "body": json.dumps({"tableId": table_b, "pinned": False})},
        None,
    )
    ok_res = manual_move.handler(
        {
            "pathParameters": {"planId": plan_id},
            "body": json.dumps({"expectedVersion": 2, "guestId": rival_a["id"], "targetTableId": table_b}),
        },
        None,
    )
    assert ok_res["statusCode"] == 200
    ok_body = json.loads(ok_res["body"])
    assert ok_body["version"] == 3
    assert ok_body["violations"]["hard_violations"] > 0
    assert any(
        e["kind"] == "same_table" and {e["guestA"], e["guestB"]} == {rival_a["id"], rival_b_id}
        for e in ok_body["rivalEdges"]
    )
