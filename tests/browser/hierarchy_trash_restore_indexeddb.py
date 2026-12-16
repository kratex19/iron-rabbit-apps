#!/usr/bin/env python3
"""
Iron Rabbit — real-browser verification for permanent hierarchy Trash/Restore.

Uses a fresh Chromium context and test-only IndexedDB records in the local app.
The test exercises the mounted Home hierarchy, its Trash modal, and persisted
hierarchy_data record. Only localhost URLs are accepted and outbound requests
are blocked.

Usage:
    python tests/browser/hierarchy_trash_restore_indexeddb.py
    python tests/browser/hierarchy_trash_restore_indexeddb.py --base-url http://127.0.0.1:3000

Requires:
    pip install playwright
    python -m playwright install chromium

No application source, production database, protected backup, or live service
is modified.
"""
from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timezone
from urllib.parse import urlparse

from playwright.async_api import async_playwright, Page


DATABASE_NAME = "IronRabbit"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def make_note(note_id: str, title: str, path: list[str]) -> dict:
    now = now_iso()
    return {
        "id": note_id,
        "title": title,
        "content": f"Test content for {title}",
        "color": "purple",
        "category": path[0],
        "subcategory": path[1] if len(path) > 1 else "",
        "category_path": path,
        "order": 1,
        "created_at": now,
        "updated_at": now,
        "last_viewed": now,
        "archived_at": None,
        "deleted_at": None,
        "pinned": False,
        "tags": [],
    }


def make_node(
    node_id: str,
    node_type: str,
    name: str,
    parent_id: str | None,
    position: int,
    children_ids: list[str],
) -> dict:
    now = now_iso()
    return {
        "id": node_id,
        "type": node_type,
        "name": name,
        "parent_id": parent_id,
        "children_ids": children_ids,
        "position": position,
        "accordion_open": False,
        "favorite": False,
        "pinned": False,
        "icon": None,
        "appearance": {},
        "description": "",
        "seo": {
            "slug": None,
            "canonical_url": None,
            "title": None,
            "description": None,
            "keywords": [],
        },
        "ecommerce": {
            "enabled": False,
            "sku": None,
            "product_id": None,
            "attributes": {},
        },
        "created_at": now,
        "updated_at": now,
    }


def make_hierarchy_record() -> dict:
    hierarchy = {
        "version": 1,
        "root_ids": ["main"],
        "nodes": {
            "main": make_node(
                "main", "M", "School Supplies", None, 0, ["writing"]
            ),
            "writing": make_node(
                "writing", "L", "Writing", "main", 0, ["pencils"]
            ),
            "pencils": make_node(
                "pencils", "L", "Pencils", "writing", 0, []
            ),
        },
    }
    return {
        "version": 1,
        "hierarchy": hierarchy,
        "trash": [],
        "retainedMetadata": {"source": "browser-test"},
        "note_associations": {
            "version": 1,
            "by_note_id": {
                "note-writing": {
                    "hierarchy_node_id": "writing",
                    "approved_type": "L",
                    "legacy_node_id": "legacy-writing",
                    "reviewed_path": ["School Supplies", "Writing"],
                    "reviewed_target_path": ["School Supplies", "Writing"],
                    "reviewed": True,
                },
                "note-pencils": {
                    "hierarchy_node_id": "pencils",
                    "approved_type": "L",
                    "legacy_node_id": "legacy-pencils",
                    "reviewed_path": ["School Supplies", "Writing", "Pencils"],
                    "reviewed_target_path": [
                        "School Supplies", "Writing", "Pencils"
                    ],
                    "reviewed": True,
                },
            },
        },
    }


async def seed_test_database(page: Page) -> None:
    notes = [
        make_note(
            "note-writing",
            "Browser Test — Writing Note",
            ["School Supplies", "Writing"],
        ),
        make_note(
            "note-pencils",
            "Browser Test — Pencils Note",
            ["School Supplies", "Writing", "Pencils"],
        ),
    ]
    settings = {
        "id": "app_settings",
        "theme_preference": "dark",
        "theme_chooser_seen": True,
        "tour_completed": True,
        "quick_access_wizard_seen": True,
        "category_tree": {},
        "view_mode": "list",
        "sort_by": "newest",
        "trash_retention_days": 7,
    }
    hierarchy_record = make_hierarchy_record()

    await page.evaluate(
        """async ({ databaseName, notes, settings, hierarchyRecord }) => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(databaseName);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const requiredStores = ["notes", "settings", "metadata", "hierarchy"];
          for (const storeName of requiredStores) {
            if (!db.objectStoreNames.contains(storeName)) {
              db.close();
              throw new Error(
                "App did not initialize required IndexedDB store: " + storeName
              );
            }
          }

          await new Promise((resolve, reject) => {
            const tx = db.transaction(requiredStores, "readwrite");
            for (const storeName of requiredStores) {
              tx.objectStore(storeName).clear();
            }
            const noteStore = tx.objectStore("notes");
            for (const note of notes) noteStore.put(note, note.id);
            tx.objectStore("settings").put(settings, "app_settings");
            tx.objectStore("metadata").put(true, "migrated_from_backend");
            tx.objectStore("hierarchy").put(hierarchyRecord, "hierarchy_data");
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(
              tx.error || new Error("Seed transaction aborted")
            );
          });
          db.close();
        }""",
        {
            "databaseName": DATABASE_NAME,
            "notes": notes,
            "settings": settings,
            "hierarchyRecord": hierarchy_record,
        },
    )


async def read_hierarchy_record(page: Page) -> dict:
    return await page.evaluate(
        """async ({ databaseName }) => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(databaseName);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const record = await new Promise((resolve, reject) => {
            const tx = db.transaction("hierarchy", "readonly");
            const request = tx.objectStore("hierarchy").get("hierarchy_data");
            request.onsuccess = () => resolve(request.result ?? null);
            request.onerror = () => reject(request.error);
          });
          db.close();
          return record;
        }""",
        {"databaseName": DATABASE_NAME},
    )


async def prepare_page(browser, base_url: str):
    context = await browser.new_context(service_workers="block")
    page = await context.new_page()

    async def block_non_local_requests(route):
        hostname = urlparse(route.request.url).hostname
        if hostname in ("127.0.0.1", "localhost", "::1"):
            await route.continue_()
        else:
            await route.abort()

    await context.route("**/*", block_non_local_requests)
    await page.goto(f"{base_url}/?screenshot=1", wait_until="domcontentloaded")
    await page.locator(
        '[data-testid="empty-state-glyph"], [data-testid="notes-grouped-permanent-hierarchy"]'
    ).first.wait_for(timeout=30000)
    await seed_test_database(page)
    await page.reload(wait_until="domcontentloaded")
    await page.locator(
        '[data-testid="notes-grouped-permanent-hierarchy"]'
    ).wait_for(timeout=30000)
    await page.locator('[data-testid="home-hierarchy-node-main"]').wait_for(
        timeout=30000
    )
    return context, page


async def expand_main_category(page: Page) -> None:
    row = page.locator('[data-testid="hierarchy-row-main"]')
    if await row.get_attribute("aria-expanded") != "true":
        await row.click()
    await page.locator(
        '[data-testid="home-hierarchy-node-writing"]'
    ).wait_for(timeout=10000)


async def test_hierarchy_trash_and_restore_persist_in_indexeddb(
    browser, base_url: str
) -> None:
    context, page = await prepare_page(browser, base_url)
    try:
        await expand_main_category(page)
        writing_node = page.locator(
            '[data-testid="home-hierarchy-node-writing"]'
        )
        pencils_node = page.locator(
            '[data-testid="home-hierarchy-node-pencils"]'
        )
        assert await writing_node.count() == 1, "Writing node did not render"
        assert await pencils_node.count() == 1, "Pencils child did not render"
        await page.get_by_text(
            "Browser Test — Writing Note", exact=True
        ).wait_for(timeout=10000)
        await page.get_by_text(
            "Browser Test — Pencils Note", exact=True
        ).wait_for(timeout=10000)

        await page.locator('[data-testid="hierarchy-trash-writing"]').click()
        modal = page.locator('[data-testid="hierarchy-trash-modal"]')
        await modal.wait_for(timeout=10000)
        entry = page.locator('[data-testid="hierarchy-trash-entry-0"]')
        await entry.wait_for(timeout=10000)
        assert await entry.get_attribute("data-hierarchy-root-id") == "writing"

        await page.wait_for_function(
            """() => !document.querySelector(
              '[data-testid="home-hierarchy-node-writing"]'
            ) && !document.querySelector(
              '[data-testid="home-hierarchy-node-pencils"]'
            )""",
            timeout=10000,
        )

        trashed_record = await read_hierarchy_record(page)
        assert trashed_record is not None, "Hierarchy record disappeared"
        active_nodes = trashed_record["hierarchy"]["nodes"]
        assert "writing" not in active_nodes, "Writing remains active after Trash"
        assert "pencils" not in active_nodes, "Pencils remains active after Trash"
        assert len(trashed_record["trash"]) == 1, "Expected one Trash entry"
        trash_entry = trashed_record["trash"][0]
        assert trash_entry["root_id"] == "writing"
        assert set(trash_entry["nodes"]) == {"writing", "pencils"}
        assert trash_entry["note_associations"]["by_note_id"] == {
            "note-writing": {
                "hierarchy_node_id": "writing",
                "approved_type": "L",
                "legacy_node_id": "legacy-writing",
                "reviewed_path": ["School Supplies", "Writing"],
                "reviewed_target_path": ["School Supplies", "Writing"],
                "reviewed": True,
            },
            "note-pencils": {
                "hierarchy_node_id": "pencils",
                "approved_type": "L",
                "legacy_node_id": "legacy-pencils",
                "reviewed_path": [
                    "School Supplies", "Writing", "Pencils"
                ],
                "reviewed_target_path": [
                    "School Supplies", "Writing", "Pencils"
                ],
                "reviewed": True,
            },
        }
        assert trashed_record["note_associations"]["by_note_id"] == {}

        await page.locator(
            '[data-testid="hierarchy-trash-restore-0"]'
        ).click()
        await page.locator(
            '[data-testid="hierarchy-trash-empty"]'
        ).wait_for(timeout=10000)

        restored_record = await read_hierarchy_record(page)
        assert restored_record["trash"] == [], "Trash entry remained after Restore"
        assert set(restored_record["hierarchy"]["nodes"]) == {
            "main", "writing", "pencils"
        }
        assert restored_record["hierarchy"]["nodes"]["writing"][
            "parent_id"
        ] == "main"
        assert restored_record["hierarchy"]["nodes"]["pencils"][
            "parent_id"
        ] == "writing"
        assert set(
            restored_record["note_associations"]["by_note_id"]
        ) == {"note-writing", "note-pencils"}

        await page.keyboard.press("Escape")
        await expand_main_category(page)
        await page.get_by_text(
            "Browser Test — Writing Note", exact=True
        ).wait_for(timeout=10000)
        await page.get_by_text(
            "Browser Test — Pencils Note", exact=True
        ).wait_for(timeout=10000)

        await page.reload(wait_until="domcontentloaded")
        await page.locator(
            '[data-testid="notes-grouped-permanent-hierarchy"]'
        ).wait_for(timeout=30000)
        await expand_main_category(page)
        await page.locator(
            '[data-testid="home-hierarchy-node-pencils"]'
        ).wait_for(timeout=10000)
        persisted_record = await read_hierarchy_record(page)
        assert persisted_record["trash"] == []
        assert set(persisted_record["note_associations"]["by_note_id"]) == {
            "note-writing", "note-pencils"
        }
        print(
            "PASS: permanent hierarchy subtree Trash/Restore preserves "
            "node IDs, parent links, note associations, and IndexedDB state"
        )
    finally:
        await context.close()



async def seed_missing_parent_restore_fixture(page: Page) -> None:
    """Seed a child and its parent as separate Trash entries."""
    record = {
        "version": 1,
        "hierarchy": {
            "version": 1,
            "root_ids": ["main", "trigger"],
            "nodes": {
                "main": make_node("main", "M", "School Supplies", None, 0, []),
                "trigger": make_node("trigger", "M", "Trash Test Trigger", None, 1, []),
            },
        },
        # The child intentionally precedes its missing parent in Trash.
        "trash": [
            {
                "root_id": "child",
                "original_parent_id": "parent",
                "original_position": 0,
                "nodes": {
                    "child": make_node("child", "L", "Child Item", "parent", 0, []),
                },
                "trashed_at": now_iso(),
            },
            {
                "root_id": "parent",
                "original_parent_id": None,
                "original_position": 2,
                "nodes": {
                    "parent": make_node("parent", "M", "Parent Category", None, 2, []),
                },
                "trashed_at": now_iso(),
            },
        ],
        "retainedMetadata": {"source": "missing-parent-browser-test"},
        "note_associations": {"version": 1, "by_note_id": {}},
    }
    await page.evaluate(
        """async ({ databaseName, record }) => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(databaseName);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          await new Promise((resolve, reject) => {
            const tx = db.transaction("hierarchy", "readwrite");
            tx.objectStore("hierarchy").put(record, "hierarchy_data");
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error("Fixture seed aborted"));
          });
          db.close();
        }""",
        {"databaseName": DATABASE_NAME, "record": record},
    )


async def test_missing_parent_restore_keeps_trash_entry(
    browser, base_url: str
) -> None:
    context, page = await prepare_page(browser, base_url)
    try:
        await seed_missing_parent_restore_fixture(page)
        await page.reload(wait_until="domcontentloaded")
        await page.locator(
            '[data-testid="notes-grouped-permanent-hierarchy"]'
        ).wait_for(timeout=30000)
        await page.locator('[data-testid="home-hierarchy-node-trigger"]').wait_for(
            timeout=10000
        )

        # Trash a harmless active fixture node to open the actual Trash modal.
        await page.locator('[data-testid="hierarchy-trash-trigger"]').click()
        modal = page.locator('[data-testid="hierarchy-trash-modal"]')
        await modal.wait_for(timeout=10000)

        child_entry = page.locator('[data-testid="hierarchy-trash-entry-0"]')
        parent_entry = page.locator('[data-testid="hierarchy-trash-entry-1"]')
        await child_entry.wait_for(timeout=10000)
        await parent_entry.wait_for(timeout=10000)
        assert await child_entry.get_attribute("data-hierarchy-root-id") == "child"
        assert await parent_entry.get_attribute("data-hierarchy-root-id") == "parent"

        before_failed_restore = await read_hierarchy_record(page)
        assert before_failed_restore is not None
        before_hierarchy = before_failed_restore["hierarchy"]
        before_trash = before_failed_restore["trash"]

        # The parent is absent from the active tree. The failed restore must
        # leave the hierarchy and Trash array unchanged.
        await page.locator('[data-testid="hierarchy-trash-restore-0"]').click()
        error = page.locator('[data-testid="hierarchy-trash-error"]')
        await error.wait_for(timeout=10000)
        error_text = await error.inner_text()
        assert "parent" in error_text.lower(), error_text

        after_failed_restore = await read_hierarchy_record(page)
        assert after_failed_restore["hierarchy"] == before_hierarchy, (
            "Failed child restore partially changed the active hierarchy"
        )
        assert after_failed_restore["trash"] == before_trash, (
            "Failed child restore removed or modified a Trash entry"
        )
        assert await child_entry.count() == 1, (
            "Child Trash entry disappeared after restore failed"
        )
        assert "child" not in after_failed_restore["hierarchy"]["nodes"]
        assert "parent" not in after_failed_restore["hierarchy"]["nodes"]

        # Restore the parent first; the child remains at Trash index zero.
        await page.locator('[data-testid="hierarchy-trash-restore-1"]').click()
        await page.wait_for_function(
            """() => document.querySelector(
              '[data-testid="hierarchy-trash-entry-1"]'
            )?.getAttribute("data-hierarchy-root-id") === "trigger" """,
            timeout=10000,
        )
        after_parent_restore = await read_hierarchy_record(page)
        assert "parent" in after_parent_restore["hierarchy"]["nodes"]
        assert after_parent_restore["hierarchy"]["nodes"]["parent"]["parent_id"] is None
        assert after_parent_restore["trash"][0]["root_id"] == "child"

        await page.locator('[data-testid="hierarchy-trash-restore-0"]').click()
        await page.wait_for_function(
            """() => document.querySelector(
              '[data-testid="hierarchy-trash-entry-0"]'
            )?.getAttribute("data-hierarchy-root-id") === "trigger" """,
            timeout=10000,
        )

        restored = await read_hierarchy_record(page)
        assert restored["hierarchy"]["nodes"]["parent"]["id"] == "parent"
        assert restored["hierarchy"]["nodes"]["child"]["id"] == "child"
        assert restored["hierarchy"]["nodes"]["child"]["parent_id"] == "parent"
        remaining_roots = {entry["root_id"] for entry in restored["trash"]}
        assert "child" not in remaining_roots
        assert "parent" not in remaining_roots
        assert await page.locator(
            '[data-testid="hierarchy-trash-error"]'
        ).count() == 0, "Successful retry left a stale restore error visible"

        await page.keyboard.press("Escape")
        await page.locator('[data-testid="home-hierarchy-node-parent"]').wait_for(
            timeout=10000
        )
        print(
            "PASS: missing-parent restore fails atomically, preserves the Trash "
            "entry and UI error, then succeeds after restoring the parent first"
        )
    finally:
        await context.close()



async def run(base_url: str) -> None:
    parsed = urlparse(base_url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"Invalid --base-url: {base_url!r}")
    if parsed.hostname not in ("127.0.0.1", "localhost", "::1"):
        raise ValueError(
            "Safety stop: this browser test only accepts localhost URLs; "
            "it must not run against production or another remote service."
        )

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(args=["--no-sandbox"])
        try:
            await test_hierarchy_trash_and_restore_persist_in_indexeddb(
                browser, base_url
            )
            await test_missing_parent_restore_keeps_trash_entry(
                browser, base_url
            )
        finally:
            await browser.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--base-url",
        default="http://127.0.0.1:3000",
        help="Local frontend URL (localhost only; default: http://127.0.0.1:3000)",
    )
    args = parser.parse_args()
    asyncio.run(run(args.base_url.rstrip("/")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
