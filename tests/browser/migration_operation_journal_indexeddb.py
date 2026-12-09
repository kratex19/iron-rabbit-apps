#!/usr/bin/env python3
"""
Iron Rabbit — real Chromium verification for the migration operation journal.

Uses two independent browser tabs racing against one isolated native IndexedDB
database. It never opens the normal IronRabbit application database or contacts
external services. The local frontend must already be running.

Usage:
    python tests/browser/migration_operation_journal_indexeddb.py
    python tests/browser/migration_operation_journal_indexeddb.py --base-url http://127.0.0.1:3000
"""
from __future__ import annotations

import argparse
import asyncio
import json
import uuid
from urllib.parse import urlparse

from playwright.async_api import async_playwright


async def run_phase(name: str, operation, timeout_seconds: int = 90):
    """Print the exact browser-test phase and bound its wait time."""
    print(f"[migration-journal] START {name}", flush=True)
    try:
        result = await asyncio.wait_for(operation, timeout=timeout_seconds)
    except asyncio.TimeoutError as error:
        print(f"[migration-journal] TIMEOUT {name} after {timeout_seconds}s", flush=True)
        raise TimeoutError(f"Migration journal browser phase timed out: {name}") from error
    except Exception as error:
        print(f"[migration-journal] FAIL {name}: {type(error).__name__}: {error}", flush=True)
        raise
    print(f"[migration-journal] PASS {name}", flush=True)
    return result


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:3000")
    args = parser.parse_args()

    parsed = urlparse(args.base_url)
    if parsed.scheme not in {"http", "https"} or parsed.hostname not in {"127.0.0.1", "localhost"}:
        raise SystemExit("Refusing to run: browser tests require a localhost base URL.")

    database_name = "IronRabbitMigrationJournalTwoTab_" + uuid.uuid4().hex
    async with async_playwright() as playwright:
        browser = await run_phase("launch Chromium", playwright.chromium.launch(), 45)
        context = await run_phase("create two-tab isolated context", browser.new_context(service_workers="block"), 45)
        page_a = await context.new_page()
        page_b = await context.new_page()

        async def restrict_network(route):
            request_url = urlparse(route.request.url)
            if request_url.hostname in {"127.0.0.1", "localhost"}:
                await route.continue_()
            else:
                await route.abort()

        await page_a.route("**/*", restrict_network)
        await page_b.route("**/*", restrict_network)

        try:
            url = args.base_url.rstrip("/") + "/?migrationOperationJournalTest=1"
            responses = await run_phase("load both migration journal tabs", asyncio.gather(
                page_a.goto(url, wait_until="domcontentloaded", timeout=90000),
                page_b.goto(url, wait_until="domcontentloaded", timeout=90000),
            ), 100)
            if any(response is None or response.status >= 400 for response in responses):
                raise RuntimeError("Local frontend did not return successful pages for both tabs.")

            for page in (page_a, page_b):
                await run_phase("wait for migration journal harness", page.wait_for_function(
                    "() => Boolean(window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST__) "
                    "|| Boolean(window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST_ERROR__)",
                    timeout=60000,
                ), 70)
                harness_error = await page.evaluate(
                    "() => window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST_ERROR__ || null"
                )
                if harness_error:
                    raise RuntimeError("Journal browser harness failed to load: " + harness_error)

            await run_phase("seed isolated journal database", page_a.evaluate(
                "({ name }) => window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST__.seed(name)",
                {"name": database_name},
            ), 45)

            async def prepare(page, owner):
                return await page.evaluate(
                    """async ({ name, owner }) => {
                      try {
                        const value = await window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST__.prepare(name, owner);
                        return { status: "fulfilled", value };
                      } catch (error) {
                        return { status: "rejected", code: error?.code || null, message: error?.message || String(error) };
                      }
                    }""",
                    {"name": database_name, "owner": owner},
                )

            contenders = await run_phase("race journal preparation across two tabs", asyncio.gather(
                prepare(page_a, "browser-tab-a"),
                prepare(page_b, "browser-tab-b"),
            ), 60)
            successes = [item for item in contenders if item["status"] == "fulfilled"]
            failures = [item for item in contenders if item["status"] == "rejected"]
            if len(successes) != 1 or len(failures) != 1:
                raise AssertionError("Two-tab race did not produce exactly one winner: " + json.dumps(contenders))
            if failures[0]["code"] != "OPERATION_ALREADY_ACTIVE":
                raise AssertionError("Losing tab returned the wrong error: " + json.dumps(failures[0]))

            winning_owner = "browser-tab-a" if contenders[0]["status"] == "fulfilled" else "browser-tab-b"
            records = await run_phase("inspect durable PREPARED journal", page_a.evaluate(
                "name => window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST__.inspect(name)",
                database_name,
            ), 45)
            by_key = {item["key"]: item["value"] for item in records}
            operation = by_key.get("migration_operation:browser-journal-operation")
            if operation is None or operation.get("state") != "PREPARED":
                raise AssertionError("Winning operation was not durably PREPARED.")
            if operation.get("owner_id") != winning_owner:
                raise AssertionError("Journal owner does not match winning tab.")
            if by_key.get("migration_operation:active", {}).get("operation_id") != operation.get("operation_id"):
                raise AssertionError("Active pointer does not identify the winning operation.")
            if by_key.get("migration_operation_event:browser-journal-operation:1", {}).get("to_state") != "PREPARED":
                raise AssertionError("Append-only PREPARED event was not recorded.")
            if by_key.get("migration_snapshot:browser-journal-snapshot", {}).get("status") != "READY":
                raise AssertionError("Immutable snapshot is missing or no longer READY.")

            cancelled = await run_phase("cancel PREPARED operation", page_b.evaluate(
                """({ name, owner }) =>
                  window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST__.cancel(name, owner)""",
                {"name": database_name, "owner": winning_owner},
            ), 45)
            if cancelled.get("status") != "CANCELLED":
                raise AssertionError("PREPARED cancellation did not succeed: " + json.dumps(cancelled))

            final_records = await run_phase("verify durable cancellation and retained records", page_a.evaluate(
                "name => window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST__.inspect(name)",
                database_name,
            ), 45)
            final = {item["key"]: item["value"] for item in final_records}
            final_operation = final.get("migration_operation:browser-journal-operation")
            if final_operation is None or final_operation.get("state") != "CANCELLED":
                raise AssertionError("Cancellation state was not durably committed.")
            if "migration_operation:active" in final:
                raise AssertionError("Active pointer remained after cancellation.")
            if not all(
                key in final
                for key in (
                    "migration_operation_event:browser-journal-operation:1",
                    "migration_operation_event:browser-journal-operation:2",
                    "migration_snapshot:browser-journal-snapshot",
                )
            ):
                raise AssertionError("Cancellation lost an append-only event or the immutable snapshot.")

            recovery = await run_phase("run migration recovery rollback and conflict scenarios", page_a.evaluate(
                "() => window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST__.runRecovery()"
            ), 120)

            # Exercise the production StorageService against a genuine active
            # migration journal in a separate, fresh browser storage partition.
            # This prevents the fixed IronRabbit database name from ever
            # touching a developer's or user's existing browser data.
            guard_context = await run_phase("create fresh StorageService guard context", browser.new_context(service_workers="block"), 45)
            guard_page = await guard_context.new_page()
            await guard_page.route("**/*", restrict_network)
            try:
                guard_response = await run_phase("load isolated StorageService guard page", guard_page.goto(url, wait_until="domcontentloaded", timeout=90000), 100)
                if guard_response is None or guard_response.status >= 400:
                    raise RuntimeError("Isolated StorageService guard page did not load successfully.")
                await run_phase("wait for StorageService guard harness", guard_page.wait_for_function(
                    "() => Boolean(window.__IRON_RABBIT_MIGRATION_STORAGE_SERVICE_GUARD_TEST__) "
                    "|| Boolean(window.__IRON_RABBIT_MIGRATION_STORAGE_SERVICE_GUARD_TEST_ERROR__)",
                    timeout=60000,
                ), 70)
                guard_harness_error = await guard_page.evaluate(
                    "() => window.__IRON_RABBIT_MIGRATION_STORAGE_SERVICE_GUARD_TEST_ERROR__ || null"
                )
                if guard_harness_error:
                    raise RuntimeError("StorageService guard harness failed to load: " + guard_harness_error)
                storage_guard = await run_phase("exercise real StorageService destructive-operation guards", guard_page.evaluate(
                    "() => window.__IRON_RABBIT_MIGRATION_STORAGE_SERVICE_GUARD_TEST__()"
                ), 120)
                if storage_guard.get("status") != "passed":
                    raise AssertionError(
                        "StorageService migration guard integration failed: " + json.dumps(storage_guard)
                    )
            finally:
                await guard_context.close()

            print(json.dumps({
                "status": "passed",
                "recovery": recovery,
                "storageServiceGuard": storage_guard,
                "tabs": 2,
                "successfulPreparations": len(successes),
                "rejectedPreparations": len(failures),
                "rejectionCode": failures[0]["code"],
                "winningOwner": winning_owner,
                "cancellation": "passed",
                "appendOnlyEvents": 2,
                "snapshotRetained": True,
            }, indent=2, sort_keys=True))
        finally:
            await context.close()
            await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
