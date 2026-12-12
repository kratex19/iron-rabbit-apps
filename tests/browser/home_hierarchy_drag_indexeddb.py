#!/usr/bin/env python3
"""
Iron Rabbit — real-browser verification for Home hierarchy drag/reorder.

Seeds a fresh Chromium context with an isolated IndexedDB fixture, performs a
real pointer drag through the visible Home hierarchy drag handle, and verifies
the permanent-ID subtree, note associations, note records, ordering, and
reload persistence.

Only localhost URLs are accepted. All non-local requests are blocked. This
test does not touch application source, production data, protected backups,
Emergent, or the live service.

Usage:
    python tests/browser/home_hierarchy_drag_indexeddb.py
    python tests/browser/home_hierarchy_drag_indexeddb.py --base-url http://127.0.0.1:3000
"""
from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timezone
from urllib.parse import urlparse

from playwright.async_api import async_playwright, Page


DATABASE_NAME = "IronRabbit"
EXPECTED_NODE_IDS = {"main-a", "main-b", "a-child", "a-desc", "b-child", "b-desc"}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def make_note(note_id: str, title: str, path: list[str]) -> dict:
    now = now_iso()
    return {
        "id": note_id,
        "title": title,
        "content": f"Isolated browser test content for {title}",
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


def make_association(node_id: str, path: list[str]) -> dict:
    return {
        "hierarchy_node_id": node_id,
        "approved_type": "L",
        "legacy_node_id": f"legacy-{node_id}",
        "reviewed_path": path,
        "reviewed_target_path": path,
        "reviewed": True,
    }


def make_fixture() -> tuple[list[dict], dict, dict]:
    nodes = {
        "main-a": make_node("main-a", "M", "Category A", None, 0, ["a-child"]),
        "a-child": make_node("a-child", "L", "Alpha", "main-a", 0, ["a-desc"]),
        "a-desc": make_node("a-desc", "L", "Alpha Detail", "a-child", 0, []),
        "main-b": make_node("main-b", "M", "Category B", None, 1, ["b-child"]),
        "b-child": make_node("b-child", "L", "Beta", "main-b", 0, ["b-desc"]),
        "b-desc": make_node("b-desc", "L", "Beta Detail", "b-child", 0, []),
    }
    hierarchy = {
        "version": 1,
        "root_ids": ["main-a", "main-b"],
        "nodes": nodes,
    }
    associations = {
        "version": 1,
        "by_note_id": {
            "note-a-child": make_association("a-child", ["Category A", "Alpha"]),
            "note-a-desc": make_association(
                "a-desc", ["Category A", "Alpha", "Alpha Detail"]
            ),
            "note-b-child": make_association("b-child", ["Category B", "Beta"]),
            "note-b-desc": make_association(
                "b-desc", ["Category B", "Beta", "Beta Detail"]
            ),
        },
    }
    record = {
        "version": 1,
        "hierarchy": hierarchy,
        "trash": [],
        "retainedMetadata": {"source": "home-hierarchy-drag-browser-test"},
        "note_associations": associations,
    }
    notes = [
        make_note("note-a-child", "Browser Test Alpha Note", ["Category A", "Alpha"]),
        make_note(
            "note-a-desc",
            "Browser Test Alpha Detail Note",
            ["Category A", "Alpha", "Alpha Detail"],
        ),
        make_note("note-b-child", "Browser Test Beta Note", ["Category B", "Beta"]),
        make_note(
            "note-b-desc",
            "Browser Test Beta Detail Note",
            ["Category B", "Beta", "Beta Detail"],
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
    return notes, settings, record


async def seed_test_database(page: Page) -> None:
    notes, settings, hierarchy_record = make_fixture()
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
              throw new Error("Missing initialized IndexedDB store: " + storeName);
            }
          }
          await new Promise((resolve, reject) => {
            const tx = db.transaction(requiredStores, "readwrite");
            for (const storeName of requiredStores) tx.objectStore(storeName).clear();
            for (const note of notes) tx.objectStore("notes").put(note, note.id);
            tx.objectStore("settings").put(settings, "app_settings");
            tx.objectStore("metadata").put(true, "migrated_from_backend");
            tx.objectStore("hierarchy").put(hierarchyRecord, "hierarchy_data");
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error("Fixture seed aborted"));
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


async def read_test_notes(page: Page) -> dict:
    return await page.evaluate(
        """async ({ databaseName, ids }) => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(databaseName);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const notes = await new Promise((resolve, reject) => {
            const tx = db.transaction("notes", "readonly");
            const store = tx.objectStore("notes");
            const values = {};
            let remaining = ids.length;
            if (!remaining) resolve(values);
            for (const id of ids) {
              const request = store.get(id);
              request.onsuccess = () => {
                values[id] = request.result ?? null;
                remaining -= 1;
                if (!remaining) resolve(values);
              };
              request.onerror = () => reject(request.error);
            }
          });
          db.close();
          return notes;
        }""",
        {
            "databaseName": DATABASE_NAME,
            "ids": ["note-a-child", "note-a-desc", "note-b-child", "note-b-desc"],
        },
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
    await page.locator('[data-testid="empty-state-glyph"]').wait_for(timeout=30000)
    await seed_test_database(page)
    await page.reload(wait_until="domcontentloaded")
    await page.locator(
        '[data-testid="notes-grouped-permanent-hierarchy"]'
    ).wait_for(timeout=30000)
    await page.locator('[data-testid="home-hierarchy-node-main-a"]').wait_for(
        timeout=10000
    )
    await page.locator('[data-testid="home-hierarchy-node-main-b"]').wait_for(
        timeout=10000
    )
    # The React hierarchy can render before the inline startup splash finishes
    # its 1.4s delay and fade. Wait for the overlay to be removed so real mouse
    # input reaches the drag handle rather than the fixed splash layer.
    await page.locator("#ir-boot-splash").wait_for(
        state="detached",
        timeout=10000,
    )
    return context, page


async def drag_with_real_pointer(page: Page, source_testid: str, target_testid: str) -> None:
    source = page.locator(f'[data-testid="{source_testid}"]')
    target = page.locator(f'[data-testid="{target_testid}"]')
    source_box = await source.bounding_box()
    target_box = await target.bounding_box()
    assert source_box, f"Drag source not visible: {source_testid}"
    assert target_box, f"Drop target not visible: {target_testid}"

    start_x = source_box["x"] + source_box["width"] / 2
    start_y = source_box["y"] + source_box["height"] / 2
    # Aim slightly below the target centre so the dragged rectangle finishes
    # below it, expressing an unambiguous insert-after intent.
    end_x = target_box["x"] + target_box["width"] / 2
    end_y = target_box["y"] + target_box["height"] * 0.72

    await page.mouse.move(start_x, start_y)
    await page.mouse.down()
    await page.mouse.move(start_x + 8, start_y + 8, steps=2)
    await page.mouse.move(end_x, end_y, steps=24)
    await page.mouse.up()


def assert_hierarchy_after_move(record: dict, expected_associations: dict) -> None:
    assert record is not None, "Persisted hierarchy record is missing"
    hierarchy = record["hierarchy"]
    nodes = hierarchy["nodes"]
    assert set(nodes) == EXPECTED_NODE_IDS, (
        f"Permanent node IDs changed: {sorted(nodes)}"
    )
    assert hierarchy["root_ids"] == ["main-b", "main-a"], (
        f"Root order was not persisted: {hierarchy['root_ids']}"
    )
    assert nodes["main-b"]["position"] == 0
    assert nodes["main-a"]["position"] == 1
    assert nodes["a-child"]["parent_id"] == "main-a"
    assert nodes["a-desc"]["parent_id"] == "a-child"
    assert nodes["b-child"]["parent_id"] == "main-b"
    assert nodes["b-desc"]["parent_id"] == "b-child"
    assert nodes["main-a"]["children_ids"] == ["a-child"]
    assert nodes["a-child"]["children_ids"] == ["a-desc"]
    assert nodes["main-b"]["children_ids"] == ["b-child"]
    assert nodes["b-child"]["children_ids"] == ["b-desc"]
    assert record["trash"] == []
    assert record["note_associations"] == expected_associations, (
        "Reviewed note-to-node associations changed during hierarchy reorder"
    )


async def test_real_home_hierarchy_drag_persists_subtree_and_associations(browser, base_url: str) -> None:
    context, page = await prepare_page(browser, base_url)
    page_errors: list[str] = []
    page.on("pageerror", lambda error: page_errors.append(str(error)))
    try:
        before_record = await read_hierarchy_record(page)
        before_notes = await read_test_notes(page)
        expected_associations = before_record["note_associations"]
        assert before_record["hierarchy"]["root_ids"] == ["main-a", "main-b"]
        assert set(before_record["hierarchy"]["nodes"]) == EXPECTED_NODE_IDS
        assert all(note is not None for note in before_notes.values())

        # Capture browser-level pointer delivery before exercising the dedicated
        # drag handle. This tells us whether Playwright's mouse gesture reaches
        # the handle and whether the pointer sensor receives its activation path.
        await page.evaluate(
            """() => {
              window.__irPointerEvents = [];
              for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) {
                document.addEventListener(type, event => {
                  const tagged = event.target instanceof Element
                    ? event.target.closest("[data-testid]")
                    : null;
                  window.__irPointerEvents.push({
                    type,
                    testid: tagged?.getAttribute("data-testid") ?? null,
                    target: event.target?.tagName ?? null,
                    x: Math.round(event.clientX),
                    y: Math.round(event.clientY),
                    pointerType: event.pointerType,
                    isPrimary: event.isPrimary,
                    button: event.button,
                    buttons: event.buttons,
                    defaultPrevented: event.defaultPrevented,
                    path: event.composedPath().slice(0, 8).map(item => ({
                      tag: item?.tagName ?? null,
                      testid: item?.getAttribute?.("data-testid") ?? null,
                      id: item?.id ?? null,
                      className: typeof item?.className === "string" ? item.className : null,
                    })),
                  });
                }, true);
              }
            }"""
        )
        await drag_with_real_pointer(
            page,
            "hierarchy-drag-handle-main-a",
            "hierarchy-row-main-b",
        )
        pointer_diagnostics = await page.evaluate(
            """() => ({
              events: window.__irPointerEvents ?? [],
              source: (() => {
                const element = document.querySelector(
                  '[data-testid="hierarchy-drag-handle-main-a"]'
                );
                if (!element) return null;
                const rect = element.getBoundingClientRect();
                const style = getComputedStyle(element);
                return {
                  rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                  pointerEvents: style.pointerEvents,
                  disabled: element.disabled,
                  ariaDisabled: element.getAttribute("aria-disabled"),
                  outerHTML: element.outerHTML,
                  hitTest: (() => {
                    const hit = document.elementFromPoint(
                      rect.x + rect.width / 2,
                      rect.y + rect.height / 2
                    );
                    return hit ? {
                      tag: hit.tagName,
                      testid: hit.closest("[data-testid]")?.getAttribute("data-testid") ?? null,
                      id: hit.id,
                      className: typeof hit.className === "string" ? hit.className : null,
                      path: (() => {
                        const result = [];
                        let current = hit;
                        while (current && result.length < 8) {
                          const computed = getComputedStyle(current);
                          result.push({
                            tag: current.tagName,
                            testid: current.getAttribute?.("data-testid") ?? null,
                            id: current.id ?? null,
                            className: typeof current.className === "string" ? current.className : null,
                            pointerEvents: computed.pointerEvents,
                            position: computed.position,
                            zIndex: computed.zIndex,
                          });
                          current = current.parentElement;
                        }
                        return result;
                      })(),
                    } : null;
                  })(),
                };
              })(),
              target: (() => {
                const element = document.querySelector(
                  '[data-testid="hierarchy-row-main-b"]'
                );
                if (!element) return null;
                const rect = element.getBoundingClientRect();
                return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
              })(),
            })"""
        )
        print("HOME HIERARCHY POINTER DIAGNOSTICS: " + str(pointer_diagnostics))

        # Sample both IndexedDB and the visible root list after the real pointer
        # interaction. This distinguishes a missed drag from a transient write
        # or a later overwrite, without changing application code.
        drag_diagnostics = await page.evaluate(
            """async () => {
              const samples = [];
              for (let index = 0; index < 20; index += 1) {
                const db = await new Promise((resolve, reject) => {
                  const request = indexedDB.open("IronRabbit");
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
                const root = document.querySelector(
                  '[data-testid="home-hierarchy-root-dropzone"]'
                );
                const uiOrder = root
                  ? Array.from(root.children)
                      .filter(child => child.hasAttribute("data-hierarchy-node-id"))
                      .map(child => child.getAttribute("data-hierarchy-node-id"))
                  : [];
                samples.push({
                  stored: record?.hierarchy?.root_ids ?? null,
                  ui: uiOrder,
                  moveError: document.querySelector(
                    '[data-testid="home-hierarchy-move-error"]'
                  )?.textContent ?? null,
                });
                await new Promise(resolve => setTimeout(resolve, 100));
              }
              return samples;
            }"""
        )
        print("HOME HIERARCHY DRAG DIAGNOSTICS: " + str(drag_diagnostics))

        moved_record = await read_hierarchy_record(page)
        assert_hierarchy_after_move(moved_record, expected_associations)
        assert await page.locator(
            '[data-testid="home-hierarchy-node-main-b"]'
        ).count() == 1
        assert await page.locator(
            '[data-testid="home-hierarchy-node-main-a"]'
        ).count() == 1
        root_order = await page.locator(
            '[data-testid="home-hierarchy-root-dropzone"]'
        ).evaluate(
            """element => Array.from(element.children)
              .filter(child => child.hasAttribute("data-hierarchy-node-id"))
              .map(child => child.getAttribute("data-hierarchy-node-id"))"""
        )
        assert root_order == ["main-b", "main-a"], (
            f"Home UI did not reflect persisted root order: {root_order}"
        )

        after_notes = await read_test_notes(page)
        assert after_notes == before_notes, (
            "A hierarchy-only reorder unexpectedly modified note records"
        )
        assert not page_errors, f"Browser page errors occurred: {page_errors}"

        # A fresh page load must reconstruct the same hierarchy from IndexedDB.
        await page.reload(wait_until="domcontentloaded")
        await page.locator(
            '[data-testid="notes-grouped-permanent-hierarchy"]'
        ).wait_for(timeout=30000)
        await page.locator('[data-testid="home-hierarchy-node-main-b"]').wait_for(
            timeout=10000
        )
        reloaded_record = await read_hierarchy_record(page)
        assert_hierarchy_after_move(reloaded_record, expected_associations)
        reloaded_order = await page.locator(
            '[data-testid="home-hierarchy-root-dropzone"]'
        ).evaluate(
            """element => Array.from(element.children)
              .filter(child => child.hasAttribute("data-hierarchy-node-id"))
              .map(child => child.getAttribute("data-hierarchy-node-id"))"""
        )
        assert reloaded_order == ["main-b", "main-a"], (
            f"Reloaded Home UI order is incorrect: {reloaded_order}"
        )
        assert await read_test_notes(page) == before_notes
        print(
            "PASS: real Home drag handle reorders Main Categories while preserving "
            "permanent IDs, descendant parent links, reviewed note associations, "
            "note records, and IndexedDB reload state"
        )
    finally:
        await context.close()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Real Chromium Home hierarchy drag/reorder IndexedDB test"
    )
    parser.add_argument(
        "--base-url",
        default="http://127.0.0.1:3000",
        help="Local frontend URL (localhost only; default: http://127.0.0.1:3000)",
    )
    return parser.parse_args()


async def run(base_url: str) -> None:
    parsed = urlparse(base_url)
    if parsed.scheme not in ("http", "https") or parsed.hostname not in (
        "127.0.0.1", "localhost", "::1"
    ):
        raise SystemExit(
            "Safety stop: browser tests only accept localhost URLs; "
            "production and remote services are never test targets."
        )

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(args=["--no-sandbox"])
        try:
            await test_real_home_hierarchy_drag_persists_subtree_and_associations(
                browser, base_url.rstrip("/")
            )
        finally:
            await browser.close()


def main() -> int:
    args = parse_args()
    asyncio.run(run(args.base_url))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
