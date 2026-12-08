#!/usr/bin/env python3
"""
Iron Rabbit — real Chromium verification for migration snapshot capture.

Runs the production capture module against isolated, native browser IndexedDB
databases. The app's normal IronRabbit database and all live services remain
untouched. The local frontend must already be running.

Usage:
    python tests/browser/migration_snapshot_capture_indexeddb.py
    python tests/browser/migration_snapshot_capture_indexeddb.py --base-url http://127.0.0.1:3000
"""
from __future__ import annotations

import argparse
import asyncio
import json
from urllib.parse import urlparse

from playwright.async_api import async_playwright


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:3000")
    args = parser.parse_args()

    parsed = urlparse(args.base_url)
    if parsed.scheme not in {"http", "https"} or parsed.hostname not in {"127.0.0.1", "localhost"}:
        raise SystemExit("Refusing to run: browser tests require a localhost base URL.")

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch()
        context = await browser.new_context(service_workers="block")
        page = await context.new_page()

        async def restrict_network(route):
            request_url = urlparse(route.request.url)
            if request_url.hostname in {"127.0.0.1", "localhost"}:
                await route.continue_()
            else:
                await route.abort()

        await page.route("**/*", restrict_network)
        try:
            url = args.base_url.rstrip("/") + "/?migrationSnapshotCaptureTest=1"
            response = await page.goto(url, wait_until="domcontentloaded", timeout=120000)
            if response is None or response.status >= 400:
                raise RuntimeError("Local frontend did not return a successful page response.")

            await page.wait_for_function(
                "() => typeof window.__IRON_RABBIT_MIGRATION_SNAPSHOT_BROWSER_TEST__ === 'function' "
                "|| Boolean(window.__IRON_RABBIT_MIGRATION_SNAPSHOT_BROWSER_TEST_ERROR__)",
                timeout=60000,
            )
            harness_error = await page.evaluate(
                "() => window.__IRON_RABBIT_MIGRATION_SNAPSHOT_BROWSER_TEST_ERROR__ || null"
            )
            if harness_error:
                raise RuntimeError("Snapshot browser harness failed to load: " + harness_error)

            result = await page.evaluate(
                "() => window.__IRON_RABBIT_MIGRATION_SNAPSHOT_BROWSER_TEST__()"
            )
            if result.get("status") != "passed":
                raise AssertionError("Snapshot browser harness did not report success: " + json.dumps(result))
            print(json.dumps(result, indent=2, sort_keys=True))
        finally:
            await context.close()
            await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
