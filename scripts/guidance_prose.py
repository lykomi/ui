"""Reconcile factual phrases in otherwise hand-written procedures."""

import ast
import json
import re
import yaml


def value(rule, get):
    _, _, source, field, _, _ = rule
    raw = get(source)
    if field == "packageManager":
        pin = json.loads(raw)["packageManager"]
        if not re.fullmatch(r"pnpm@[0-9]{1,4}(?:[.][0-9]{1,4}){2}", pin):
            raise ValueError("Check the workspace package manager pin")
        return pin
    if field.startswith("choices.") or field in {
        "GLOBAL_ROLE_ACTIONS",
        "BUILT_IN_ROLES",
    }:
        if field.startswith("choices."):
            spec = yaml.load(raw, Loader=yaml.BaseLoader)["on"]["workflow_dispatch"][
                "inputs"
            ][field.split(".")[1]]
            items = spec.get("options")
            if (
                spec.get("type") != "choice"
                or not isinstance(items, list)
                or ("default" in spec and spec["default"] not in items)
            ):
                raise ValueError("Review workflow options and default")
        else:
            # Only literal keys from the declared mapping. Never import application code.
            maps = [
                n.value
                for n in ast.parse(raw).body
                if isinstance(n, ast.AnnAssign)
                and isinstance(n.target, ast.Name)
                and n.target.id == field
            ]
            if len(maps) != 1 or not isinstance(maps[0], ast.Dict):
                raise ValueError("Review role declarations")
            items = [ast.literal_eval(k) for k in maps[0].keys]
        if (
            not 1 <= len(items) <= 40
            or any(
                not isinstance(x, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,60}", x)
                for x in items
            )
            or len(set(items)) != len(items)
        ):
            raise ValueError("Review ambiguous handbook choices")
        return ", ".join(f"`{x}`" for x in items)
    if field == "required_inputs":
        inputs = yaml.load(raw, Loader=yaml.BaseLoader)["on"]["workflow_dispatch"][
            "inputs"
        ]
        keys = [
            key
            for key, spec in inputs.items()
            if spec.get("required", "false").lower() == "true"
        ]
        if not 0 < len(keys) <= 20 or any(
            not re.fullmatch(r"[a-zA-Z0-9_-]{1,60}", k) for k in keys
        ):
            raise ValueError("Review required form inputs")
        return ", ".join(f"`{key}`" for key in keys)
    if field.startswith("selector."):
        text = json.loads(raw)["targets"][field.split(".")[1]]["cli_environment"]
    elif field == "node":
        text = json.loads(raw)["engines"]["node"]
        if not re.fullmatch(r">=[0-9]+(?:\.[0-9]+){0,2}", text):
            raise ValueError("Review compound Node version range")
        text = text[2:]
    elif field.startswith("default."):
        spec = yaml.load(raw, Loader=yaml.BaseLoader)["on"]["workflow_dispatch"][
            "inputs"
        ][field.split(".")[1]]
        text = spec["default"]
        if "options" in spec and text not in spec["options"]:
            raise ValueError("Unknown workflow default")
    else:
        matches = re.findall(
            r"^ +" + re.escape(field) + r""": ['"]?([0-9.]+)['"]? *$""", raw, re.M
        )
        if len(set(matches)) != 1:
            raise ValueError(f"{source} needs a single {field} value")
        text = matches[0]
    if not re.fullmatch(r"[a-zA-Z0-9]+(?:[.-][a-zA-Z0-9]+)*", text) or len(text) > 50:
        raise ValueError("Non-literal evidence needs review")
    return text


def revise(config, get):
    changes = {}
    seen = set()
    for rule in config.get("prose", []):
        role, path, source, field, prefix, suffix = rule
        if role not in ("admin", "dev", "deploy") or not re.fullmatch(
            r"(?:docs/)?[A-Za-z0-9_-]+\.md", path
        ):
            raise ValueError("Invalid handbook binding")
        body = changes[path] if path in changes else get(path)
        # Match a single value, never discard an author's surrounding explanation.
        slot = (
            r"(`[a-zA-Z0-9_-]{1,60}`(?:, `[a-zA-Z0-9_-]{1,60}`){0,19})"
            if field == "required_inputs"
            else r"([A-Za-z0-9.-]{1,50})"
        )
        # Paired markers let authors rewrite either side of a claim. Only a
        # literal or a bounded list can be replaced, never a sentence.
        if prefix.startswith("<!-- fact:"):
            tag = re.fullmatch(r"<!-- fact:([a-z0-9-]+) -->(`?)", prefix)
            if (
                not tag
                or suffix != f"{tag[2]}<!-- /fact:{tag[1]} -->"
                or body.count(prefix.rstrip("`")) != 1
                or body.count(suffix.lstrip("`")) != 1
                or (path, tag[1]) in seen
            ):
                raise ValueError("Review unpaired handbook markers")
            seen.add((path, tag[1]))
            if field.startswith("choices.") or field in {
                "GLOBAL_ROLE_ACTIONS",
                "BUILT_IN_ROLES",
            }:
                slot = r"(`[a-zA-Z0-9_-]{1,60}`(?:, `[a-zA-Z0-9_-]{1,60}`){0,39})"
            elif field == "packageManager":
                slot = r"(pnpm@[0-9]{1,4}(?:[.][0-9]{1,4}){2})"
        pattern = re.escape(prefix) + slot + re.escape(suffix)
        matches = list(re.finditer(pattern, body))
        if len(matches) != 1 or body.count(prefix) != 1:
            raise ValueError(
                f"Review missing or ambiguous {role} claim in {path} against {source}"
            )
        start, end = matches[0].span(1)
        fact = value(rule, get)
        if field == "default.environment" and fact.lower() in {"dev", "qa", "prod"}:
            fact = fact.upper()
        changes[path] = body[:start] + fact + body[end:]
    return {path: body for path, body in changes.items() if get(path) != body}
