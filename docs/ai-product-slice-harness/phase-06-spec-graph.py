#!/usr/bin/env python3
"""Parse numbered Phase 06 specs into a dependency graph and execution waves."""

from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

PRODUCTS = [
    "packages/lib/worldgen-files",
    "packages/lib/chunk-sampler",
    "packages/lib/minecraft-session",
    "packages/datastore/experiment-store",
    "apps/fast-preview-lab",
    "apps/minecraft-lab",
]

SPEC_NAME_RE = re.compile(r"\b(\d{2}-[A-Za-z0-9._-]+\.md)\b")
PRODUCT_PATH_RE = re.compile(
    r"\b((?:packages/(?:lib|datastore)|apps)/[A-Za-z0-9._-]+)\b"
)
STAGE_RE = re.compile(r"stage\s+`?(\d{2}-)`?", re.IGNORECASE)
HEADER_STOP_RE = re.compile(r"^(spec status:|# )", re.IGNORECASE)
DONE_DIR_RELATIVE = Path("docs/ai-product-slice-harness/phase-06-done")
MARKER_STATUSES = {"succeeded", "failed"}


class GraphError(Exception):
    pass


def spec_id(product: str, filename: str) -> str:
    return f"{product}/{filename}"


def default_done_dir(root: Path) -> Path:
    return root / DONE_DIR_RELATIVE


def marker_filename(sid: str) -> str:
    """Key a marker by product path plus spec filename so names cannot collide."""
    return sid.replace("/", "__") + ".done"


def marker_path(done_dir: Path, sid: str) -> Path:
    return done_dir / marker_filename(sid)


def parse_marker(path: Path) -> dict[str, str]:
    fields: dict[str, str] = {}
    if not path.is_file():
        return fields
    for raw in path.read_text().splitlines():
        if ":" not in raw:
            continue
        key, value = raw.split(":", 1)
        fields[key.strip().lower()] = value.strip()
    return fields


def marker_status(done_dir: Path, sid: str) -> str:
    fields = parse_marker(marker_path(done_dir, sid))
    status = fields.get("status", "").lower()
    if status in MARKER_STATUSES:
        return status
    if fields:
        return "invalid"
    return "missing"


def spec_is_done(done_dir: Path, sid: str) -> bool:
    return marker_status(done_dir, sid) == "succeeded"


def load_done_ids(done_dir: Path, specs: dict[str, dict]) -> list[str]:
    return sorted(sid for sid in specs if spec_is_done(done_dir, sid))


def write_marker(
    done_dir: Path,
    sid: str,
    status: str,
    run_id: str = "",
    label: str = "",
) -> Path:
    status = status.strip().lower()
    if status not in MARKER_STATUSES:
        raise GraphError(f"marker status must be succeeded or failed, got {status}")
    done_dir.mkdir(parents=True, exist_ok=True)
    path = marker_path(done_dir, sid)
    timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    lines = [
        f"STATUS: {status}",
        f"SPEC: {sid}",
        f"TIMESTAMP: {timestamp}",
    ]
    if label:
        lines.append(f"LABEL: {label}")
    if run_id:
        lines.append(f"RUN_ID: {run_id}")
    path.write_text("\n".join(lines) + "\n")
    return path


def load_numbered_specs(root: Path) -> dict[str, dict]:
    specs: dict[str, dict] = {}
    for product in PRODUCTS:
        specs_dir = root / product / "docs" / "specs"
        if not specs_dir.is_dir():
            raise GraphError(f"missing specs directory: {product}/docs/specs")
        numbered = sorted(specs_dir.glob("[0-9][0-9]-*.md"))
        if not numbered:
            raise GraphError(f"no numbered specs in {product}/docs/specs")
        for path in numbered:
            sid = spec_id(product, path.name)
            specs[sid] = {
                "id": sid,
                "product": product,
                "filename": path.name,
                "path": str(path.relative_to(root)),
                "label": f"{Path(product).name}-{path.name[:-3]}",
            }
    return specs


def header_lines(text: str) -> list[str]:
    lines = []
    for raw in text.splitlines():
        if HEADER_STOP_RE.match(raw.strip()):
            break
        lines.append(raw)
    return lines


def parse_depends_blocks(text: str) -> tuple[str, str]:
    depends = ""
    cross_lines: list[str] = []
    in_cross = False
    for raw in header_lines(text):
        line = raw.strip()
        lower = line.lower()
        if lower.startswith("depends on:"):
            depends = line.split(":", 1)[1].strip()
            in_cross = False
            continue
        if lower.startswith("cross-product depends on:") or lower.startswith(
            "cross-product depends on:"
        ):
            rest = line.split(":", 1)[1].strip()
            in_cross = True
            if rest:
                cross_lines.append(rest)
            continue
        if in_cross:
            if not line:
                continue
            if "not a build prerequisite" in lower:
                break
            cross_lines.append(line)
    return depends, "\n".join(cross_lines)


def specs_for_product(specs: dict[str, dict], product: str) -> list[dict]:
    return [spec for spec in specs.values() if spec["product"] == product]


def resolve_stage(specs: dict[str, dict], product: str, stage: str) -> str:
    matches = [
        spec["id"]
        for spec in specs_for_product(specs, product)
        if spec["filename"].startswith(stage)
    ]
    if len(matches) == 1:
        return matches[0]
    if not matches:
        raise GraphError(f"no numbered spec in {product} matches stage {stage}")
    raise GraphError(
        f"stage {stage} in {product} matches more than one spec: {', '.join(matches)}"
    )


def resolve_filename(specs: dict[str, dict], product: str, filename: str) -> str:
    sid = spec_id(product, filename)
    if sid not in specs:
        raise GraphError(f"dependency {filename} was not found in {product}")
    return sid


def resolve_token(token: str, current_product: str, specs: dict[str, dict]) -> list[str]:
    token = token.strip().strip("`").strip()
    if not token or token.lower() == "none":
        return []

    products = PRODUCT_PATH_RE.findall(token)
    filenames = SPEC_NAME_RE.findall(token)
    stages = STAGE_RE.findall(token)
    resolved: list[str] = []

    if filenames:
        for filename in filenames:
            product = products[0] if products else current_product
            if products and filename not in {
                spec["filename"] for spec in specs_for_product(specs, product)
            }:
                # Filename may belong to a later product mention on the same token.
                owners = [
                    candidate
                    for candidate in products
                    if spec_id(candidate, filename) in specs
                ]
                if len(owners) == 1:
                    product = owners[0]
            resolved.append(resolve_filename(specs, product, filename))
        return resolved

    if products and stages:
        for product in products:
            for stage in stages:
                resolved.append(resolve_stage(specs, product, stage))
        return resolved

    if stages and not products:
        for stage in stages:
            resolved.append(resolve_stage(specs, current_product, stage))
        return resolved

    raise GraphError(f"unresolvable dependency declaration: {token}")


def parse_dependency_text(
    text: str, current_product: str, specs: dict[str, dict]
) -> list[str]:
    if not text or text.strip().lower() == "none":
        return []
    deps: list[str] = []
    chunks = re.split(r"[;\n]", text)
    for chunk in chunks:
        chunk = chunk.strip().lstrip("-").strip()
        if not chunk or chunk.lower() == "none":
            continue
        if "not a build prerequisite" in chunk.lower():
            continue
        if not SPEC_NAME_RE.search(chunk) and not PRODUCT_PATH_RE.search(chunk) and not STAGE_RE.search(chunk):
            continue
        # A comma-separated same-product list is common on Depends On lines.
        if (
            "," in chunk
            and not PRODUCT_PATH_RE.search(chunk)
            and "filename will be" not in chunk.lower()
        ):
            for part in chunk.split(","):
                deps.extend(resolve_token(part, current_product, specs))
            continue
        deps.extend(resolve_token(chunk, current_product, specs))
    # Preserve order, drop duplicates.
    seen = set()
    ordered = []
    for dep in deps:
        if dep not in seen:
            seen.add(dep)
            ordered.append(dep)
    return ordered


def build_graph(root: Path) -> dict:
    specs = load_numbered_specs(root)
    edges: dict[str, list[str]] = {}
    missing_depends = []

    for sid, spec in specs.items():
        text = (root / spec["path"]).read_text()
        depends, cross = parse_depends_blocks(text)
        if not depends:
            missing_depends.append(spec["path"])
            continue
        deps = parse_dependency_text(depends, spec["product"], specs)
        if cross:
            deps.extend(parse_dependency_text(cross, spec["product"], specs))
        # Drop self-deps if a spec names itself.
        edges[sid] = [dep for dep in deps if dep != sid]

    if missing_depends:
        raise GraphError(
            "missing Depends On line:\n  " + "\n  ".join(missing_depends)
        )

    cycles = find_cycles(edges)
    if cycles:
        rendered = ["dependency cycle detected; refusing to launch Phase 06:"]
        for cycle in cycles:
            rendered.append("  " + " -> ".join(cycle))
        raise GraphError("\n".join(rendered))

    waves = topological_waves(edges)
    return {
        "specs": specs,
        "edges": edges,
        "waves": waves,
    }


def find_cycles(edges: dict[str, list[str]]) -> list[list[str]]:
    cycles: list[list[str]] = []
    visiting: set[str] = set()
    visited: set[str] = set()
    stack: list[str] = []

    def dfs(node: str) -> None:
        visiting.add(node)
        stack.append(node)
        for dep in edges.get(node, []):
            if dep in visiting:
                start = stack.index(dep)
                cycle = stack[start:] + [dep]
                if cycle not in cycles:
                    cycles.append(cycle)
                continue
            if dep not in visited:
                dfs(dep)
        stack.pop()
        visiting.remove(node)
        visited.add(node)

    for node in sorted(edges):
        if node not in visited:
            dfs(node)
    return cycles


def topological_waves(edges: dict[str, list[str]]) -> list[list[str]]:
    remaining = {node: set(deps) for node, deps in edges.items()}
    waves: list[list[str]] = []
    while remaining:
        ready = sorted(node for node, deps in remaining.items() if not deps)
        if not ready:
            leftover = ", ".join(sorted(remaining))
            raise GraphError(
                "dependency cycle detected; refusing to launch Phase 06: "
                f"unresolved nodes {leftover}"
            )
        waves.append(ready)
        for node in ready:
            remaining.pop(node)
        for deps in remaining.values():
            deps.difference_update(ready)
    return waves


def remaining_edges(edges: dict[str, list[str]], done: set[str]) -> dict[str, list[str]]:
    remaining: dict[str, list[str]] = {}
    for node, deps in edges.items():
        if node in done:
            continue
        remaining[node] = [dep for dep in deps if dep not in done]
    return remaining


def resume_waves(edges: dict[str, list[str]], done: set[str]) -> list[list[str]]:
    leftover = remaining_edges(edges, done)
    if not leftover:
        return []
    return topological_waves(leftover)


def wave_payload(graph: dict, waves: list[list[str]]) -> list[dict]:
    payload = []
    for index, wave in enumerate(waves, start=1):
        payload.append(
            {
                "wave": index,
                "specs": [
                    {
                        "id": sid,
                        "label": graph["specs"][sid]["label"],
                        "path": graph["specs"][sid]["path"],
                        "filename": graph["specs"][sid]["filename"],
                        "depends_on": graph["edges"][sid],
                    }
                    for sid in wave
                ],
            }
        )
    return payload


def plan_to_dict(graph: dict, done_dir: Path | None = None) -> dict:
    done_ids: list[str] = []
    if done_dir is not None:
        done_ids = load_done_ids(done_dir, graph["specs"])
    done = set(done_ids)
    outstanding = sorted(sid for sid in graph["specs"] if sid not in done)
    resume = resume_waves(graph["edges"], done)
    return {
        "waves": wave_payload(graph, graph["waves"]),
        "resume_waves": wave_payload(graph, resume),
        "spec_count": len(graph["specs"]),
        "done": done_ids,
        "outstanding": outstanding,
        "done_count": len(done_ids),
        "outstanding_count": len(outstanding),
        "done_dir": str(done_dir) if done_dir is not None else "",
    }


def print_plan(plan: dict) -> None:
    print(f"Phase 06 spec graph: {plan['spec_count']} numbered specs")
    for wave in plan["waves"]:
        print(f"Wave {wave['wave']}: {len(wave['specs'])} spec(s) in parallel")
        for spec in wave["specs"]:
            deps = ", ".join(spec["depends_on"]) if spec["depends_on"] else "none"
            print(f"  {spec['id']}")
            print(f"    depends on: {deps}")
    print()
    print(
        f"Done markers: {plan['done_count']} succeeded, "
        f"{plan['outstanding_count']} outstanding"
    )
    if plan["done"]:
        print("Skip already done:")
        for sid in plan["done"]:
            print(f"  {sid}")
    if not plan["resume_waves"]:
        print("Resume waves: none; every numbered spec already has a successful done marker.")
        return
    print("Resume waves (not-yet-done specs whose dependencies are done or absent):")
    for wave in plan["resume_waves"]:
        print(f"Resume wave {wave['wave']}: {len(wave['specs'])} spec(s) in parallel")
        for spec in wave["specs"]:
            deps = ", ".join(spec["depends_on"]) if spec["depends_on"] else "none"
            print(f"  {spec['id']}")
            print(f"    depends on: {deps}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--done-dir")
    parser.add_argument("--write-marker")
    parser.add_argument("--marker-status", choices=sorted(MARKER_STATUSES))
    parser.add_argument("--run-id", default="")
    parser.add_argument("--label", default="")
    parser.add_argument("--is-done")
    args = parser.parse_args()

    if args.self_test:
        return run_self_test()

    if not args.root:
        parser.error("--root is required unless --self-test is set")

    root = Path(args.root)
    done_dir = Path(args.done_dir) if args.done_dir else default_done_dir(root)

    if args.write_marker:
        if not args.marker_status:
            parser.error("--write-marker requires --marker-status")
        try:
            path = write_marker(
                done_dir,
                args.write_marker,
                args.marker_status,
                run_id=args.run_id,
                label=args.label,
            )
        except GraphError as exc:
            print(str(exc), file=sys.stderr)
            return 2
        print(path)
        return 0

    if args.is_done:
        return 0 if spec_is_done(done_dir, args.is_done) else 1

    try:
        graph = build_graph(root)
        plan = plan_to_dict(graph, done_dir)
    except GraphError as exc:
        print(str(exc), file=sys.stderr)
        return 2

    if args.json:
        json.dump(plan, sys.stdout, indent=2)
        print()
        return 0

    print_plan(plan)
    return 0


def run_self_test() -> int:
    # Cycle detection names the loop and does not invent a wave order.
    edges = {
        "a": ["b"],
        "b": ["a"],
        "c": [],
    }
    cycles = find_cycles(edges)
    if not cycles:
        print("self-test failed: expected a cycle", file=sys.stderr)
        return 1
    rendered = " -> ".join(cycles[0])
    if "a" not in rendered or "b" not in rendered:
        print(f"self-test failed: cycle did not name both nodes: {rendered}", file=sys.stderr)
        return 1

    waves = topological_waves({"a": [], "b": ["a"], "c": [], "d": ["b", "c"]})
    if waves != [["a", "c"], ["b"], ["d"]]:
        print(f"self-test failed: unexpected waves {waves}", file=sys.stderr)
        return 1

    # Resume scheduling: done deps count as satisfied, so later specs can
    # run in parallel with other outstanding work.
    resume = resume_waves(
        {"a": [], "b": ["a"], "c": [], "d": ["b", "c"]},
        {"a"},
    )
    if resume != [["b", "c"], ["d"]]:
        print(f"self-test failed: unexpected resume waves {resume}", file=sys.stderr)
        return 1

    if resume_waves({"a": [], "b": ["a"]}, {"a", "b"}):
        print("self-test failed: completed graph should have no resume waves", file=sys.stderr)
        return 1

    with tempfile.TemporaryDirectory() as tmp:
        done_dir = Path(tmp)
        sid = "packages/lib/worldgen-files/01-example.md"
        write_marker(done_dir, sid, "failed", run_id="test-run", label="example")
        if spec_is_done(done_dir, sid):
            print("self-test failed: failed marker was treated as done", file=sys.stderr)
            return 1
        write_marker(done_dir, sid, "succeeded", run_id="test-run", label="example")
        if not spec_is_done(done_dir, sid):
            print("self-test failed: succeeded marker was not treated as done", file=sys.stderr)
            return 1
        expected = done_dir / "packages__lib__worldgen-files__01-example.md.done"
        if marker_path(done_dir, sid) != expected:
            print("self-test failed: marker filename was not keyed by spec id", file=sys.stderr)
            return 1
        fields = parse_marker(expected)
        if fields.get("status") != "succeeded" or not fields.get("timestamp"):
            print("self-test failed: marker did not record status and timestamp", file=sys.stderr)
            return 1

    print("self-test passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
