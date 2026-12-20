"""
DynamoDB + S3 helpers.
- to_ddb/from_ddb handle Decimal <-> int/float conversion recursively.
- put_json/get_json for S3 claim-check snapshots.
Uses only stdlib + boto3 (available in Lambda).
"""
from __future__ import annotations

import json
from decimal import Decimal
from typing import Any

try:
    import boto3  # type: ignore
except Exception:  # pragma: no cover - boto3 not needed for local solver tests
    boto3 = None


def to_ddb(value: Any) -> Any:
    """Recursively convert Python values to DynamoDB-safe values.
    - float -> Decimal(str(value)) to avoid binary float issues
    - int/bool/str/None pass through
    - dict/list recurse
    """
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        # Use repr-like but stable string; str() is fine for our magnitudes
        return Decimal(str(value))
    if isinstance(value, Decimal):
        return value
    if isinstance(value, dict):
        return {k: to_ddb(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [to_ddb(v) for v in value]
    return value


def from_ddb(value: Any) -> Any:
    """Recursively convert DynamoDB values to plain Python.
    - Decimal that is an integer -> int
    - Decimal otherwise -> float
    """
    if isinstance(value, list):
        return [from_ddb(v) for v in value]
    if isinstance(value, dict):
        return {k: from_ddb(v) for k, v in value.items()}
    if isinstance(value, Decimal):
        if value == value.to_integral_value():
            return int(value)
        return float(value)
    return value


def _ddb_resource():
    if boto3 is None:
        raise RuntimeError("boto3 is required for DynamoDB operations")
    return boto3.resource("dynamodb")


def _s3_client():
    if boto3 is None:
        raise RuntimeError("boto3 is required for S3 operations")
    return boto3.client("s3")


def ddb_table(table_name: str):
    return _ddb_resource().Table(table_name)


def put_item(table_name: str, item: dict) -> None:
    ddb_table(table_name).put_item(Item=to_ddb(item))


def get_item(table_name: str, key: dict) -> dict | None:
    resp = ddb_table(table_name).get_item(Key=key)
    item = resp.get("Item")
    return from_ddb(item) if item else None


def update_item(table_name: str, key: dict, update_expression: str,
                expr_attr_values: dict, expr_attr_names: dict | None = None,
                condition_expression: str | None = None) -> dict:
    kwargs: dict[str, Any] = {
        "Key": key,
        "UpdateExpression": update_expression,
        "ExpressionAttributeValues": to_ddb(expr_attr_values),
        "ReturnValues": "ALL_NEW",
    }
    if expr_attr_names:
        kwargs["ExpressionAttributeNames"] = expr_attr_names
    if condition_expression:
        kwargs["ConditionExpression"] = condition_expression
    resp = ddb_table(table_name).update_item(**kwargs)
    return from_ddb(resp.get("Attributes", {}))


def query_items(table_name: str, key_condition_expression, expr_attr_values: dict,
                scan_forward: bool = True, limit: int | None = None) -> list[dict]:
    """Simple query wrapper. key_condition_expression can be a boto3 Key condition."""
    table = ddb_table(table_name)
    kwargs: dict[str, Any] = {
        "KeyConditionExpression": key_condition_expression,
        "ExpressionAttributeValues": to_ddb(expr_attr_values),
        "ScanIndexForward": scan_forward,
    }
    if limit:
        kwargs["Limit"] = limit
    resp = table.query(**kwargs)
    items = resp.get("Items", [])
    return from_ddb(items)


def put_json(bucket: str, key: str, obj: Any) -> str:
    body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    _s3_client().put_object(Bucket=bucket, Key=key, Body=body, ContentType="application/json")
    return key


def get_json(bucket: str, key: str) -> Any:
    resp = _s3_client().get_object(Bucket=bucket, Key=key)
    body = resp["Body"].read()
    return json.loads(body.decode("utf-8"))


def now_iso() -> str:
    import datetime as _dt
    return _dt.datetime.utcnow().replace(microsecond=0).isoformat() + "Z"


def now_epoch() -> int:
    import time as _t
    return int(_t.time())
