#!/usr/bin/env python3
"""
Iron Rabbit — isolated browser verification for category-scoped Archive/Trash.

This test uses a fresh Playwright browser context and a test-only IndexedDB
database named "IronRabbit". It exercises the real Notes app UI and then reads
the persisted note records directly from the browser's IndexedDB.

The app must already be running locally. The script rejects non-localhost
base URLs and blocks outbound requests to non-local hosts.

Usage:
    python tests/browser/category_deletion_indexeddb.py
    python tests/browser/category_deletion_indexeddb.py --base-url http://127.0.0.1:3000

Requires:
    pip install playwright
    python -m playwright install chromium

No app source, production database, or live service is modified.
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


def make_note(note_id: str, title: str, category: str) -> dict:
    now = now_iso()
    return {
        "id": note_id,
        "title": title,
        "content": f"Test content for {title}",
        "color": "purple",
        "category": category,
        "subcategory": "",
        "category_path": [category],
        "order": 1,
        "created_at": now,
        "updated_at": now,
        "last_viewed": now,
        "archived_at": None,
        "deleted_at": None,
        "pinned": False,
        "tags": [],
    }


async def seed_test_database(
    page: Page,
    notes: list[dict],
    pinned_subcategory_paths: list[list[str]] | None = None,
    hierarchy_data: dict | None = None,
  view_mode: str = "list",
) -> None:
    settings = {
        "id": "app_settings",
        "theme_preference": "dark",
        "theme_chooser_seen": True,
        "tour_completed": True,
        "quick_access_wizard_seen": True,
        "category_tree": {},
        "view_mode": view_mode,
        "sort_by": "newest",
        "trash_retention_days": 7,
        "pinned_subcategory_paths": pinned_subcategory_paths or [],
    }

    await page.evaluate(
        """async ({ databaseName, notes, settings, hierarchyData }) => {
          // The caller has already opened the local app in this fresh
          // browser context, so its localforage connection may be active.
          // Reuse the newly-created test database rather than deleting it
          // underneath an open connection.
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(databaseName);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const requiredStores = ["notes", "settings", "metadata", "hierarchy"];
          for (const storeName of requiredStores) {
            if (!db.objectStoreNames.contains(storeName)) {
              db.close();
              throw new Error("App did not initialize required IndexedDB store: " + storeName);
            }
          }

          await new Promise((resolve, reject) => {
            const tx = db.transaction(requiredStores, "readwrite");
            for (const storeName of requiredStores) tx.objectStore(storeName).clear();
            const noteStore = tx.objectStore("notes");
            for (const note of notes) noteStore.put(note, note.id);
            tx.objectStore("settings").put(settings, "app_settings");
            // Skip the one-time server migration. This test intentionally has
            // no backend dependency and uses only the records seeded above.
            tx.objectStore("metadata").put(true, "migrated_from_backend");
            const hierarchyStore = tx.objectStore("hierarchy");
            hierarchyStore.clear();
            if (hierarchyData !== null) {
              hierarchyStore.put(hierarchyData, "hierarchy_data");
            } else {
              // These tests exercise the legacy category-management UI.
              // A deliberately invalid hierarchy record keeps the app on its
              // fail-closed legacy renderer instead of triggering the new
              // first-run empty-hierarchy initialization.
              hierarchyStore.put(
                { version: -1, hierarchy: null, trash: [] },
                "hierarchy_data"
              );
            }
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error("Seed transaction aborted"));
          });
          db.close();
        }""",
        {
            "databaseName": DATABASE_NAME,
            "notes": notes,
            "settings": settings,
            "hierarchyData": hierarchy_data,
        },
    )


async def read_note(page: Page, note_id: str) -> dict | None:
    return await page.evaluate(
        """async ({ databaseName, noteId }) => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(databaseName);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const value = await new Promise((resolve, reject) => {
            const tx = db.transaction("notes", "readonly");
            const request = tx.objectStore("notes").get(noteId);
            request.onsuccess = () => resolve(request.result ?? null);
            request.onerror = () => reject(request.error);
          });
          db.close();
          return value;
        }""",
        {"databaseName": DATABASE_NAME, "noteId": note_id},
    )


async def read_hierarchy_data(page: Page) -> dict | None:
    return await page.evaluate(
        """async ({ databaseName }) => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(databaseName);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const value = await new Promise((resolve, reject) => {
            const tx = db.transaction("hierarchy", "readonly");
            const request = tx.objectStore("hierarchy").get("hierarchy_data");
            request.onsuccess = () => resolve(request.result ?? null);
            request.onerror = () => reject(request.error);
          });
          db.close();
          return value;
        }""",
        {"databaseName": DATABASE_NAME},
    )


async def read_settings(page: Page) -> dict:
    return await page.evaluate(
        """async ({ databaseName }) => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(databaseName);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const value = await new Promise((resolve, reject) => {
            const tx = db.transaction("settings", "readonly");
            const request = tx.objectStore("settings").get("app_settings");
            request.onsuccess = () => resolve(request.result ?? {});
            request.onerror = () => reject(request.error);
          });
          db.close();
          return value;
        }""",
        {"databaseName": DATABASE_NAME},
    )


async def edit_note_content_in_indexeddb(page: Page, note_id: str) -> None:
    await page.evaluate(
        """async ({ databaseName, noteId }) => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(databaseName);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          await new Promise((resolve, reject) => {
            const tx = db.transaction("notes", "readwrite");
            const store = tx.objectStore("notes");
            const get = store.get(noteId);
            get.onsuccess = () => {
              const note = get.result;
              if (!note) {
                tx.abort();
                reject(new Error("Note disappeared before edit-preservation check"));
                return;
              }
              note.content = "Edited after lifecycle action";
              note.updated_at = new Date().toISOString();
              store.put(note, noteId);
            };
            get.onerror = () => reject(get.error);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error("Edit transaction aborted"));
          });
          db.close();
        }""",
        {"databaseName": DATABASE_NAME, "noteId": note_id},
    )


async def open_category_delete_warning(page: Page, category: str) -> None:
    await page.locator(f'[data-testid="category-toggle-{category}"]').click()
    await page.locator(f'[data-testid="category-delete-{category}"]').click()
    await page.locator('[data-testid="category-delete-warning-dialog"]').wait_for()
    await page.locator('[data-testid="category-delete-warning-continue"]').click()
    await page.locator('[data-testid="delete-choice-dialog"]').wait_for()


async def wait_for_lifecycle(
    page: Page, note_id: str, field: str, *, should_be_set: bool
) -> dict:
    deadline = asyncio.get_running_loop().time() + 8
    latest = None
    while asyncio.get_running_loop().time() < deadline:
        latest = await read_note(page, note_id)
        value = latest.get(field) if latest else None
        if bool(value) is should_be_set:
            return latest
        await asyncio.sleep(0.15)
    raise AssertionError(
        f"Timed out waiting for {note_id}.{field} to be "
        f"{'set' if should_be_set else 'empty'}; last record: {latest!r}"
    )


async def wait_for_category_path(
    page: Page, note_id: str, expected_path: list[str]
) -> dict:
    deadline = asyncio.get_running_loop().time() + 8
    latest = None
    while asyncio.get_running_loop().time() < deadline:
        latest = await read_note(page, note_id)
        if latest and latest.get("category_path", []) == expected_path:
            return latest
        await asyncio.sleep(0.15)
    raise AssertionError(
        f"Timed out waiting for {note_id}.category_path to equal "
        f"{expected_path!r}; last record: {latest!r}"
    )


async def prepare_page(
    browser,
    base_url: str,
    notes: list[dict],
    pinned_subcategory_paths: list[list[str]] | None = None,
    hierarchy_data: dict | None = None,
    view_mode: str = "list",
):
    context = await browser.new_context(service_workers="block")
    page = await context.new_page()

    async def block_non_local_requests(route):
        request_host = urlparse(route.request.url).hostname
        if request_host in ("127.0.0.1", "localhost", "::1"):
            await route.continue_()
        else:
            await route.abort()

    await context.route("**/*", block_non_local_requests)

    # Establish the localhost origin and let localforage initialize its
    # database/stores in this isolated context before inserting fixture data.
    await page.goto(f"{base_url}/?screenshot=1", wait_until="domcontentloaded")
    await page.locator('[data-testid="empty-state-glyph"], [data-testid="notes-grouped-permanent-hierarchy"]').first.wait_for(timeout=30000)
    await seed_test_database(
        page, notes, pinned_subcategory_paths, hierarchy_data, view_mode
    )
    await page.reload(wait_until="domcontentloaded")
    home_marker = (
        "notes-icon-grouped"
        if view_mode == "icon"
        else (
            "notes-grouped-permanent-hierarchy"
            if hierarchy_data is not None
            else "notes-grouped"
        )
    )
    await page.locator(f'[data-testid="{home_marker}"]').wait_for(timeout=30000)
    return context, page


async def test_archive_and_undo_preserve_newer_edits(browser, base_url: str) -> None:
    target = make_note("browser-archive-target", "Archive target", "Work")
    unrelated = make_note("browser-archive-unrelated", "Unrelated note", "Personal")
    context, page = await prepare_page(browser, base_url, [target, unrelated])
    try:
        await open_category_delete_warning(page, "Work")
        await page.locator('[data-testid="delete-choice-archive"]').click()
        await page.locator('[data-testid="recent-action-pill"]').wait_for()

        archived = await wait_for_lifecycle(
            page, target["id"], "archived_at", should_be_set=True
        )
        assert archived.get("deleted_at") in (None, ""), (
            f"Archive should not set deleted_at: {archived!r}"
        )
        untouched = await read_note(page, unrelated["id"])
        assert untouched and not untouched.get("archived_at") and not untouched.get("deleted_at"), (
            f"Note outside the deleted category was changed: {untouched!r}"
        )

        # Simulate a later content edit while the note remains archived.
        # Undo must restore lifecycle state without replacing that newer text.
        await edit_note_content_in_indexeddb(page, target["id"])
        await page.locator('[data-testid="recent-action-undo"]').click()
        restored = await wait_for_lifecycle(
            page, target["id"], "archived_at", should_be_set=False
        )
        assert restored.get("deleted_at") in (None, ""), (
            f"Undo left the note in Trash: {restored!r}"
        )
        assert restored.get("content") == "Edited after lifecycle action", (
            f"Undo overwrote newer note content: {restored!r}"
        )
    finally:
        await context.close()


async def test_category_delete_includes_note_added_while_warning_is_open(
    browser, base_url: str
) -> None:
    original = make_note(
        "browser-category-concurrency-original", "Original category note", "Projects"
    )
    added = make_note(
        "browser-category-concurrency-added", "Added during warning", "Projects"
    )
    context, page = await prepare_page(browser, base_url, [original])
    try:
        # Simulate a note entering the category after the app loaded but
        # before the user opens its delete warning. The warning must query
        # current storage rather than trust the potentially stale React list.
        await page.evaluate(
            """async ({ databaseName, note }) => {
              const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open(databaseName);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              await new Promise((resolve, reject) => {
                const tx = db.transaction("notes", "readwrite");
                tx.objectStore("notes").put(note, note.id);
                tx.oncomplete = resolve;
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error || new Error("Pre-warning note insert aborted"));
              });
              db.close();
            }""",
            {"databaseName": DATABASE_NAME, "note": added},
        )

        await page.locator('[data-testid="category-toggle-Projects"]').click()
        await page.locator('[data-testid="category-delete-Projects"]').click()
        warning = page.locator('[data-testid="category-delete-warning-dialog"]')
        await warning.wait_for()
        warning_text = await warning.inner_text()
        assert "2 notes" in warning_text, warning_text

        # Simulate a third active note entering the category after the warning
        # captured its affected-note list but before the user confirms deletion.
        # Add the note through a second real app tab while the first tab's
        # warning remains open. This exercises the same localforage write path
        # used by users, rather than bypassing it with a raw IndexedDB fixture.
        concurrent_page = await context.new_page()
        await concurrent_page.goto(
            f"{base_url}/?screenshot=1", wait_until="domcontentloaded"
        )
        await concurrent_page.locator('[data-testid="notes-grouped"]').wait_for(
            timeout=30000
        )
        await concurrent_page.locator('[data-testid="fab-add-note"]').click()
        await concurrent_page.locator('[data-testid="note-modal-dialog"]').wait_for()
        await concurrent_page.locator('[data-testid="note-title-input"]').fill(
            "Concurrent category note"
        )
        await concurrent_page.locator('[data-testid="category-path-toggle"]').click()
        await concurrent_page.locator('[data-testid="category-path-add"]').click()
        await concurrent_page.locator('[data-testid="category-path-input-0"]').fill(
            "Projects"
        )
        await concurrent_page.locator('[data-testid="category-path-input-0"]').press(
            "Tab"
        )
        await concurrent_page.locator('[data-testid="note-modal-save"]').click()
        await concurrent_page.locator('[data-testid="note-modal-dialog"]').wait_for(
            state="hidden"
        )

        added_during_warning = await page.evaluate(
            """async ({ databaseName, title }) => {
              const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open(databaseName);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              const notes = await new Promise((resolve, reject) => {
                const tx = db.transaction("notes", "readonly");
                const request = tx.objectStore("notes").getAll();
                request.onsuccess = () => resolve(request.result || []);
                request.onerror = () => reject(request.error);
              });
              db.close();
              return notes.find(note => note.title === title) || null;
            }""",
            {
                "databaseName": DATABASE_NAME,
                "title": "Concurrent category note",
            },
        )
        assert added_during_warning and added_during_warning.get("category_path") == [
            "Projects"
        ], (
            "Second app tab did not persist the concurrent category note: "
            f"{added_during_warning!r}"
        )

        # The note is written directly to IndexedDB after the warning opens.
        # Confirmation must read fresh storage, update the warning from 2 to 3,
        # and require a second confirmation before opening the chooser.
        await page.locator(
            '[data-testid="category-delete-warning-continue"]'
        ).click()

        # The warning is already visible before the asynchronous IndexedDB
        # membership refresh completes. Wait for its updated count rather
        # than treating the pre-existing visible state as completion.
        await warning.get_by_text("3 notes", exact=False).first.wait_for(
            state="visible", timeout=10000
        )
        warning_text = await warning.inner_text()
        assert "3 notes" in warning_text, (
            f"Warning did not refresh after a note was added: {warning_text!r}"
        )
        assert not await page.locator(
            '[data-testid="delete-choice-dialog"]'
        ).is_visible(), "Unexpected chooser before the refreshed count was confirmed"

        await page.locator(
            '[data-testid="category-delete-warning-continue"]'
        ).click()
        await page.locator('[data-testid="delete-choice-dialog"]').wait_for()
        await page.locator('[data-testid="delete-choice-trash"]').click()
        await page.locator('[data-testid="recent-action-pill"]').wait_for()

        await wait_for_lifecycle(
            page, original["id"], "deleted_at", should_be_set=True
        )
        newly_added_before_warning = await wait_for_lifecycle(
            page, added["id"], "deleted_at", should_be_set=True
        )
        newly_added_during_warning = await wait_for_lifecycle(
            page, added_during_warning["id"], "deleted_at", should_be_set=True
        )
        for newly_added in (newly_added_before_warning, newly_added_during_warning):
            assert newly_added.get("category_path") == ["Projects"], (
                "Category deletion unexpectedly rewrote a concurrently added "
                f"note's path: {newly_added!r}"
            )
    finally:
        await context.close()


async def test_category_delete_write_failure_aborts_atomically(
    browser, base_url: str
) -> None:
    first = make_note(
        "browser-category-write-failure-first", "First rollback note", "Projects"
    )
    second = make_note(
        "browser-category-write-failure-second", "Second rollback note", "Projects"
    )
    unrelated = make_note(
        "browser-category-write-failure-unrelated", "Unrelated note", "Personal"
    )
    context, page = await prepare_page(browser, base_url, [first, second, unrelated])
    try:
        await open_category_delete_warning(page, "Projects")
        await page.locator('[data-testid="delete-choice-trash"]').wait_for()

        # Arm a test-only failure after the first real note write has been
        # queued. The second put throws DataCloneError inside the category
        # transaction callback; the app must abort that IndexedDB transaction.
        await page.evaluate(
            """() => {
              const prototype = IDBObjectStore.prototype;
              const originalPut = prototype.put;
              const state = {
                originalPut,
                putCount: 0,
                injected: false,
                armed: true,
              };
              window.__ironRabbitCategoryWriteFailure = state;
              prototype.put = function (...args) {
                if (state.armed && this.name === "notes") {
                  state.putCount += 1;
                  if (state.putCount === 2) {
                    state.injected = true;
                    throw new DOMException(
                      "Injected category note write failure",
                      "DataCloneError"
                    );
                  }
                }
                return originalPut.apply(this, args);
              };
            }"""
        )

        injection = None
        try:
            await page.locator('[data-testid="delete-choice-trash"]').click()
            warning = page.locator(
                '[data-testid="category-delete-warning-dialog"]'
            )
            await warning.wait_for(state="visible", timeout=10000)
        finally:
            # Always restore the native method, even if the UI fails to
            # reopen the warning and the test needs to report that failure.
            injection = await page.evaluate(
                """() => {
                  const state = window.__ironRabbitCategoryWriteFailure;
                  if (!state) return null;
                  state.armed = false;
                  IDBObjectStore.prototype.put = state.originalPut;
                  return {
                    putCount: state.putCount,
                    injected: state.injected,
                  };
                }"""
            )

        assert injection == {"putCount": 2, "injected": True}, (
            f"Expected the second note write to fail; observed {injection!r}"
        )

        warning = page.locator('[data-testid="category-delete-warning-dialog"]')
        warning_text = await warning.inner_text()
        assert "2 notes" in warning_text, (
            f"Retry warning did not retain the affected-note count: {warning_text!r}"
        )
        await page.locator('[data-testid="delete-choice-dialog"]').wait_for(
            state="hidden", timeout=10000
        )
        assert await page.locator('[data-testid="recent-action-pill"]').count() == 0, (
            "Failed category deletion incorrectly created a success/Undo action"
        )

        # The first put was queued before the injected failure. Both target
        # records must remain unchanged because IndexedDB abort is atomic.
        for target in (first, second):
            unchanged = await read_note(page, target["id"])
            assert unchanged, f"Target note disappeared after abort: {target['id']}"
            assert not unchanged.get("archived_at") and not unchanged.get("deleted_at"), (
                f"Failed category deletion partially changed a note: {unchanged!r}"
            )
            assert unchanged.get("category_path") == ["Projects"], (
                f"Failed category deletion changed a note's category path: {unchanged!r}"
            )

        untouched = await read_note(page, unrelated["id"])
        assert untouched and not untouched.get("archived_at") and not untouched.get("deleted_at"), (
            f"Failed category deletion changed an unrelated note: {untouched!r}"
        )
    finally:
        # Idempotent safety restore in case an earlier assertion or wait fails.
        await page.evaluate(
            """() => {
              const state = window.__ironRabbitCategoryWriteFailure;
              if (!state) return;
              state.armed = false;
              IDBObjectStore.prototype.put = state.originalPut;
            }"""
        )
        await context.close()


async def test_trash_persists_in_indexeddb(browser, base_url: str) -> None:
    target = make_note("browser-trash-target", "Trash target", "Projects")
    context, page = await prepare_page(browser, base_url, [target])
    try:
        await open_category_delete_warning(page, "Projects")
        await page.locator('[data-testid="delete-choice-trash"]').click()
        await page.locator('[data-testid="recent-action-pill"]').wait_for()

        trashed = await wait_for_lifecycle(
            page, target["id"], "deleted_at", should_be_set=True
        )
        assert trashed.get("archived_at") in (None, ""), (
            f"Trash should not leave archived_at set: {trashed!r}"
        )
        assert trashed.get("category_path") == ["Projects"], (
            f"Lifecycle action unexpectedly rewrote the category path: {trashed!r}"
        )

        # Undo must restore the trashed note to the active lifecycle state.
        await page.locator('[data-testid="recent-action-undo"]').click()
        restored = await wait_for_lifecycle(
            page, target["id"], "deleted_at", should_be_set=False
        )
        assert restored.get("archived_at") in (None, ""), (
            f"Undo left the note archived: {restored!r}"
        )
        assert restored.get("category_path") == ["Projects"], (
            f"Undo unexpectedly rewrote the category path: {restored!r}"
        )
    finally:
        await context.close()


async def test_move_subcategory_to_uncategorized_and_undo_restores_pins(
    browser, base_url: str
) -> None:
    target = make_note(
        "browser-uncategorize-pinned-target", "Pinned Projects note", "Work"
    )
    target["subcategory"] = "Projects"
    target["category_path"] = ["Work", "Projects"]
    context, page = await prepare_page(
        browser,
        base_url,
        [target],
        pinned_subcategory_paths=[["Work", "Projects"]],
    )
    try:
        await page.locator('[data-testid="category-toggle-Work"]').click()
        subgroup = page.locator('[data-testid="nested-subgroup-1-Projects"]')
        await subgroup.wait_for()
        assert await subgroup.locator(
            '[data-testid="subcategory-pin-Projects"]'
        ).get_attribute("aria-label") == "Unpin subcategory Projects"

        await subgroup.locator(
            '[data-testid="subcategory-delete-Projects"]'
        ).click()
        warning = page.locator(
            '[data-testid="category-delete-warning-dialog"]'
        )
        await warning.wait_for()
        warning_text = await warning.inner_text()
        assert "Projects" in warning_text, warning_text
        assert "1 note" in warning_text, warning_text

        # Exercise the actual NotesApp Move to Uncategorized handler.
        await page.locator(
            '[data-testid="category-delete-warning-move-uncategorized"]'
        ).click()
        await page.locator('[data-testid="recent-action-pill"]').wait_for()

        moved = await wait_for_category_path(page, target["id"], [])
        assert moved.get("category") in (None, ""), (
            f"Move to Uncategorized retained the category: {moved!r}"
        )
        assert moved.get("subcategory") in (None, ""), (
            f"Move to Uncategorized retained the subcategory: {moved!r}"
        )
        settings_after_move = await read_settings(page)
        assert ["Work", "Projects"] not in settings_after_move.get(
            "pinned_subcategory_paths", []
        ), (
            "Move to Uncategorized did not remove the pinned shortcut: "
            f"{settings_after_move!r}"
        )

        # Undo must restore the note's complete hierarchy path and its pin.
        await page.locator('[data-testid="recent-action-undo"]').click()
        restored = await wait_for_category_path(
            page, target["id"], ["Work", "Projects"]
        )
        assert restored.get("category") == "Work", (
            f"Undo did not restore the category field: {restored!r}"
        )
        assert restored.get("subcategory") == "Projects", (
            f"Undo did not restore the subcategory field: {restored!r}"
        )
        settings_after_undo = await read_settings(page)
        assert ["Work", "Projects"] in settings_after_undo.get(
            "pinned_subcategory_paths", []
        ), (
            "Undo did not restore the pinned subcategory shortcut: "
            f"{settings_after_undo!r}"
        )

        # Verify the restored shortcut renders in the real pinned rail after reload.
        await page.evaluate("localStorage.setItem('ir_pinned_subs_open', '1')")
        await page.reload(wait_until="domcontentloaded")
        await page.locator('[data-testid="notes-grouped"]').wait_for(timeout=30000)
        await page.locator('[data-testid="pinned-sub-item-Projects"]').wait_for()
        await page.locator('[data-testid="category-toggle-Work"]').click()
        await page.locator('[data-testid="nested-subgroup-1-Projects"]').wait_for()
    finally:
        await context.close()


async def test_delete_subcategory_includes_deep_descendants_and_undo_restores_paths(
    browser, base_url: str
) -> None:
    direct = make_note(
        "browser-delete-projects-direct", "Projects direct note", "Work"
    )
    direct["subcategory"] = "Projects"
    direct["category_path"] = ["Work", "Projects"]

    deep = make_note(
        "browser-delete-projects-deep", "Planning deep note", "Work"
    )
    deep["subcategory"] = "Projects"
    deep["category_path"] = ["Work", "Projects", "Planning"]

    sibling = make_note(
        "browser-delete-design-sibling", "Design sibling note", "Work"
    )
    sibling["subcategory"] = "Design"
    sibling["category_path"] = ["Work", "Design"]

    context, page = await prepare_page(
        browser,
        base_url,
        [direct, deep, sibling],
        pinned_subcategory_paths=[["Work", "Projects"]],
    )
    try:
        await page.locator('[data-testid="category-toggle-Work"]').click()
        projects = page.locator('[data-testid="nested-subgroup-1-Projects"]')
        await projects.wait_for()
        await projects.locator('[data-testid="nested-subgroup-toggle-Projects"]').click()
        await page.locator('[data-testid="nested-subgroup-2-Planning"]').wait_for()

        await projects.locator(
            '[data-testid="subcategory-delete-Projects"]'
        ).click()
        warning = page.locator(
            '[data-testid="category-delete-warning-dialog"]'
        )
        await warning.wait_for()
        warning_text = await warning.inner_text()
        assert "Projects" in warning_text, warning_text
        assert "2 notes" in warning_text, warning_text

        # The real app handler must include both direct and deeper descendants.
        await page.locator(
            '[data-testid="category-delete-warning-move-uncategorized"]'
        ).click()
        await page.locator('[data-testid="recent-action-pill"]').wait_for()

        moved_direct = await wait_for_category_path(page, direct["id"], [])
        moved_deep = await wait_for_category_path(page, deep["id"], [])
        assert moved_direct.get("category") in (None, ""), moved_direct
        assert moved_direct.get("subcategory") in (None, ""), moved_direct
        assert moved_deep.get("category") in (None, ""), moved_deep
        assert moved_deep.get("subcategory") in (None, ""), moved_deep

        untouched_sibling = await read_note(page, sibling["id"])
        assert untouched_sibling and untouched_sibling.get("category_path") == [
            "Work", "Design"
        ], (
            "Deleting Projects changed its sibling Design note: "
            f"{untouched_sibling!r}"
        )
        settings_after_move = await read_settings(page)
        assert ["Work", "Projects"] not in settings_after_move.get(
            "pinned_subcategory_paths", []
        ), (
            "Deleting Projects did not remove its pinned shortcut: "
            f"{settings_after_move!r}"
        )

        # Undo restores both descendant paths and the original pinned shortcut.
        await page.locator('[data-testid="recent-action-undo"]').click()
        restored_direct = await wait_for_category_path(
            page, direct["id"], ["Work", "Projects"]
        )
        restored_deep = await wait_for_category_path(
            page, deep["id"], ["Work", "Projects", "Planning"]
        )
        assert restored_direct.get("subcategory") == "Projects", restored_direct
        assert restored_deep.get("subcategory") == "Projects", restored_deep

        still_untouched_sibling = await read_note(page, sibling["id"])
        assert still_untouched_sibling and still_untouched_sibling.get(
            "category_path"
        ) == ["Work", "Design"], (
            "Undo changed the unrelated sibling note: "
            f"{still_untouched_sibling!r}"
        )
        settings_after_undo = await read_settings(page)
        assert ["Work", "Projects"] in settings_after_undo.get(
            "pinned_subcategory_paths", []
        ), (
            "Undo did not restore the Projects pinned shortcut: "
            f"{settings_after_undo!r}"
        )

        # Confirm the restored pin and nested hierarchy render after remount.
        await page.evaluate("localStorage.setItem('ir_pinned_subs_open', '1')")
        await page.reload(wait_until="domcontentloaded")
        await page.locator('[data-testid="notes-grouped"]').wait_for(timeout=30000)
        await page.locator('[data-testid="pinned-sub-item-Projects"]').wait_for()
        await page.locator('[data-testid="category-toggle-Work"]').click()
        projects = page.locator('[data-testid="nested-subgroup-1-Projects"]')
        await projects.wait_for()
        await projects.locator('[data-testid="nested-subgroup-toggle-Projects"]').click()
        await page.locator('[data-testid="nested-subgroup-2-Planning"]').wait_for()
    finally:
        await context.close()


async def test_archive_subcategory_includes_deep_descendants_and_undo_restores_paths(
    browser, base_url: str
) -> None:
    direct = make_note(
        "browser-archive-projects-direct", "Projects direct archive note", "Work"
    )
    direct["subcategory"] = "Projects"
    direct["category_path"] = ["Work", "Projects"]

    deep = make_note(
        "browser-archive-projects-deep", "Planning deep archive note", "Work"
    )
    deep["subcategory"] = "Projects"
    deep["category_path"] = ["Work", "Projects", "Planning"]

    sibling = make_note(
        "browser-archive-design-sibling", "Design sibling archive note", "Work"
    )
    sibling["subcategory"] = "Design"
    sibling["category_path"] = ["Work", "Design"]

    context, page = await prepare_page(
        browser,
        base_url,
        [direct, deep, sibling],
    )
    try:
        await page.locator('[data-testid="category-toggle-Work"]').click()
        projects = page.locator('[data-testid="nested-subgroup-1-Projects"]')
        await projects.wait_for()
        await projects.locator('[data-testid="nested-subgroup-toggle-Projects"]').click()
        await page.locator('[data-testid="nested-subgroup-2-Planning"]').wait_for()

        await projects.locator(
            '[data-testid="subcategory-delete-Projects"]'
        ).click()
        warning = page.locator(
            '[data-testid="category-delete-warning-dialog"]'
        )
        await warning.wait_for()
        warning_text = await warning.inner_text()
        assert "Projects" in warning_text, warning_text
        assert "2 notes" in warning_text, warning_text

        await page.locator(
            '[data-testid="category-delete-warning-continue"]'
        ).click()
        await page.locator('[data-testid="delete-choice-dialog"]').wait_for()
        await page.locator('[data-testid="delete-choice-archive"]').click()
        await page.locator('[data-testid="recent-action-pill"]').wait_for()

        archived_direct = await wait_for_lifecycle(
            page, direct["id"], "archived_at", should_be_set=True
        )
        archived_deep = await wait_for_lifecycle(
            page, deep["id"], "archived_at", should_be_set=True
        )
        for note in (archived_direct, archived_deep):
            assert note.get("deleted_at") in (None, ""), (
                f"Archive also placed a descendant in Trash: {note!r}"
            )
        assert archived_direct.get("category_path") == ["Work", "Projects"], (
            f"Archive rewrote the direct descendant path: {archived_direct!r}"
        )
        assert archived_deep.get("category_path") == [
            "Work", "Projects", "Planning"
        ], f"Archive rewrote the deep descendant path: {archived_deep!r}"

        untouched_sibling = await read_note(page, sibling["id"])
        assert untouched_sibling and not untouched_sibling.get("archived_at"), (
            f"Archiving Projects changed its sibling Design note: {untouched_sibling!r}"
        )
        assert not untouched_sibling.get("deleted_at"), (
            f"Archiving Projects placed its sibling in Trash: {untouched_sibling!r}"
        )
        assert untouched_sibling.get("category_path") == ["Work", "Design"], (
            f"Archiving Projects rewrote its sibling path: {untouched_sibling!r}"
        )

        await page.locator('[data-testid="recent-action-undo"]').click()
        restored_direct = await wait_for_lifecycle(
            page, direct["id"], "archived_at", should_be_set=False
        )
        restored_deep = await wait_for_lifecycle(
            page, deep["id"], "archived_at", should_be_set=False
        )
        for note in (restored_direct, restored_deep):
            assert note.get("deleted_at") in (None, ""), (
                f"Undo left a descendant in Trash: {note!r}"
            )
        assert restored_direct.get("category_path") == ["Work", "Projects"], (
            f"Undo did not restore the direct descendant path: {restored_direct!r}"
        )
        assert restored_deep.get("category_path") == [
            "Work", "Projects", "Planning"
        ], f"Undo did not restore the deep descendant path: {restored_deep!r}"

        still_untouched_sibling = await read_note(page, sibling["id"])
        assert still_untouched_sibling and not still_untouched_sibling.get(
            "archived_at"
        ), (
            f"Undo changed the unrelated sibling note: {still_untouched_sibling!r}"
        )
        assert still_untouched_sibling.get("category_path") == [
            "Work", "Design"
        ], f"Undo changed the sibling hierarchy path: {still_untouched_sibling!r}"

        await page.reload(wait_until="domcontentloaded")
        await page.locator('[data-testid="notes-grouped"]').wait_for(timeout=30000)
        await page.locator('[data-testid="category-toggle-Work"]').click()
        projects = page.locator('[data-testid="nested-subgroup-1-Projects"]')
        await projects.wait_for()
        await projects.locator('[data-testid="nested-subgroup-toggle-Projects"]').click()
        await page.locator('[data-testid="nested-subgroup-2-Planning"]').wait_for()
    finally:
        await context.close()


async def test_trash_subcategory_includes_deep_descendants_and_undo_restores_paths(
    browser, base_url: str
) -> None:
    direct = make_note(
        "browser-trash-projects-direct", "Projects direct trash note", "Work"
    )
    direct["subcategory"] = "Projects"
    direct["category_path"] = ["Work", "Projects"]

    deep = make_note(
        "browser-trash-projects-deep", "Planning deep trash note", "Work"
    )
    deep["subcategory"] = "Projects"
    deep["category_path"] = ["Work", "Projects", "Planning"]

    sibling = make_note(
        "browser-trash-design-sibling", "Design sibling trash note", "Work"
    )
    sibling["subcategory"] = "Design"
    sibling["category_path"] = ["Work", "Design"]

    context, page = await prepare_page(
        browser,
        base_url,
        [direct, deep, sibling],
        pinned_subcategory_paths=[["Work", "Projects"]],
    )
    try:
        await page.locator('[data-testid="category-toggle-Work"]').click()
        projects = page.locator('[data-testid="nested-subgroup-1-Projects"]')
        await projects.wait_for()
        await projects.locator('[data-testid="nested-subgroup-toggle-Projects"]').click()
        await page.locator('[data-testid="nested-subgroup-2-Planning"]').wait_for()

        await projects.locator(
            '[data-testid="subcategory-delete-Projects"]'
        ).click()
        warning = page.locator(
            '[data-testid="category-delete-warning-dialog"]'
        )
        await warning.wait_for()
        warning_text = await warning.inner_text()
        assert "Projects" in warning_text, warning_text
        assert "2 notes" in warning_text, warning_text

        await page.locator(
            '[data-testid="category-delete-warning-continue"]'
        ).click()
        await page.locator('[data-testid="delete-choice-dialog"]').wait_for()
        await page.locator('[data-testid="delete-choice-trash"]').click()
        await page.locator('[data-testid="recent-action-pill"]').wait_for()

        trashed_direct = await wait_for_lifecycle(
            page, direct["id"], "deleted_at", should_be_set=True
        )
        trashed_deep = await wait_for_lifecycle(
            page, deep["id"], "deleted_at", should_be_set=True
        )
        for note in (trashed_direct, trashed_deep):
            assert note.get("archived_at") in (None, ""), (
                f"Trash left a descendant archived: {note!r}"
            )
        assert trashed_direct.get("category_path") == ["Work", "Projects"], (
            f"Trash rewrote the direct descendant path: {trashed_direct!r}"
        )
        assert trashed_deep.get("category_path") == [
            "Work", "Projects", "Planning"
        ], f"Trash rewrote the deep descendant path: {trashed_deep!r}"

        untouched_sibling = await read_note(page, sibling["id"])
        assert untouched_sibling and not untouched_sibling.get("deleted_at"), (
            f"Trashing Projects changed its sibling Design note: {untouched_sibling!r}"
        )
        assert untouched_sibling.get("category_path") == ["Work", "Design"], (
            f"Trashing Projects rewrote its sibling path: {untouched_sibling!r}"
        )
        settings_after_trash = await read_settings(page)
        assert ["Work", "Projects"] not in settings_after_trash.get(
            "pinned_subcategory_paths", []
        ), (
            "Trashing Projects did not remove its pinned shortcut: "
            f"{settings_after_trash!r}"
        )

        await page.locator('[data-testid="recent-action-undo"]').click()
        restored_direct = await wait_for_lifecycle(
            page, direct["id"], "deleted_at", should_be_set=False
        )
        restored_deep = await wait_for_lifecycle(
            page, deep["id"], "deleted_at", should_be_set=False
        )
        assert restored_direct.get("category_path") == ["Work", "Projects"], (
            f"Undo did not restore the direct descendant path: {restored_direct!r}"
        )
        assert restored_deep.get("category_path") == [
            "Work", "Projects", "Planning"
        ], f"Undo did not restore the deep descendant path: {restored_deep!r}"

        still_untouched_sibling = await read_note(page, sibling["id"])
        assert still_untouched_sibling and not still_untouched_sibling.get(
            "deleted_at"
        ), (
            f"Undo changed the unrelated sibling note: {still_untouched_sibling!r}"
        )
        assert still_untouched_sibling.get("category_path") == [
            "Work", "Design"
        ], f"Undo changed the sibling hierarchy path: {still_untouched_sibling!r}"
        settings_after_undo = await read_settings(page)
        assert ["Work", "Projects"] in settings_after_undo.get(
            "pinned_subcategory_paths", []
        ), (
            "Undo did not restore the Projects pinned shortcut: "
            f"{settings_after_undo!r}"
        )

        await page.evaluate("localStorage.setItem('ir_pinned_subs_open', '1')")
        await page.reload(wait_until="domcontentloaded")
        await page.locator('[data-testid="notes-grouped"]').wait_for(timeout=30000)
        await page.locator('[data-testid="pinned-sub-item-Projects"]').wait_for()
        await page.locator('[data-testid="category-toggle-Work"]').click()
        projects = page.locator('[data-testid="nested-subgroup-1-Projects"]')
        await projects.wait_for()
        await projects.locator('[data-testid="nested-subgroup-toggle-Projects"]').click()
        await page.locator('[data-testid="nested-subgroup-2-Planning"]').wait_for()
    finally:
        await context.close()


async def test_empty_category_pin_cleanup_and_undo(browser, base_url: str) -> None:
    unrelated = make_note(
        "browser-empty-category-unrelated",
        "Unrelated note keeps Home populated",
        "Other",
    )
    context, page = await prepare_page(
        browser,
        base_url,
        [unrelated],
        pinned_subcategory_paths=[["Empty Projects", "Planning"]],
    )
    try:
        # Keep an intentionally empty category visible using the app's
        # supported Keep Empty Categories setting and saved category order.
        await page.evaluate(
            """async ({ databaseName }) => {
              const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open(databaseName);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              await new Promise((resolve, reject) => {
                const tx = db.transaction("settings", "readwrite");
                const store = tx.objectStore("settings");
                const get = store.get("app_settings");
                get.onsuccess = () => {
                  const settings = get.result || {};
                  settings.keep_empty_categories = true;
                  settings.category_order = ["Empty Projects", "Other"];
                  settings.sticky_categories = ["Empty Projects"];
                  store.put(settings, "app_settings");
                };
                get.onerror = () => reject(get.error);
                tx.oncomplete = resolve;
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error || new Error("Empty-category settings update aborted"));
              });
              db.close();
            }""",
            {"databaseName": DATABASE_NAME},
        )
        await page.reload(wait_until="domcontentloaded")
        await page.locator('[data-testid="notes-grouped"]').wait_for(timeout=30000)
        empty_group = page.locator('[data-testid="category-group-Empty Projects"]')
        await empty_group.wait_for(timeout=10000)
        assert await empty_group.locator('[data-testid="category-count"]').inner_text() == "0"

        await empty_group.locator('[data-testid="category-delete-Empty Projects"]').click()
        await page.locator('[data-testid="recent-action-pill"]').wait_for(timeout=10000)

        settings_after_remove = await read_settings(page)
        assert "Empty Projects" not in settings_after_remove.get("category_order", []), (
            f"Empty category remained in saved category order: {settings_after_remove!r}"
        )
        assert "Empty Projects" not in settings_after_remove.get("sticky_categories", []), (
            f"Empty category remained in sticky categories: {settings_after_remove!r}"
        )
        assert ["Empty Projects", "Planning"] not in settings_after_remove.get(
            "pinned_subcategory_paths", []
        ), f"Empty category retained a pinned descendant shortcut: {settings_after_remove!r}"
        unchanged = await read_note(page, unrelated["id"])
        assert unchanged and unchanged.get("category_path") == ["Other"], (
            f"Removing an empty category changed an unrelated note: {unchanged!r}"
        )

        await page.locator('[data-testid="recent-action-undo"]').click()
        settings_after_undo = await read_settings(page)
        assert "Empty Projects" in settings_after_undo.get("category_order", []), (
            f"Undo did not restore category order: {settings_after_undo!r}"
        )
        assert "Empty Projects" in settings_after_undo.get("sticky_categories", []), (
            f"Undo did not restore sticky category state: {settings_after_undo!r}"
        )
        assert ["Empty Projects", "Planning"] in settings_after_undo.get(
            "pinned_subcategory_paths", []
        ), f"Undo did not restore the pinned descendant shortcut: {settings_after_undo!r}"
        assert await page.locator('[data-testid="recent-action-pill"]').count() == 0
    finally:
        await context.close()


async def test_pinned_subcategory_remains_deletable(browser, base_url: str) -> None:
    target = make_note(
        "browser-pinned-subcategory-target", "Pinned Projects note", "Work"
    )
    target["subcategory"] = "Projects"
    target["category_path"] = ["Work", "Projects"]
    context, page = await prepare_page(
        browser,
        base_url,
        [target],
        pinned_subcategory_paths=[["Work", "Projects"]],
    )
    try:
        # The pinned item must remain in its original hierarchy and retain
        # the same delete control as an unpinned subcategory.
        await page.locator('[data-testid="category-toggle-Work"]').click()
        subgroup = page.locator('[data-testid="nested-subgroup-1-Projects"]')
        await subgroup.wait_for()
        pin_button = subgroup.locator('[data-testid="subcategory-pin-Projects"]')
        assert await pin_button.get_attribute("aria-label") == (
            "Unpin subcategory Projects"
        ), "Fixture did not render Projects as pinned"

        delete_button = subgroup.locator(
            '[data-testid="subcategory-delete-Projects"]'
        )
        await delete_button.wait_for()
        await delete_button.click()

        warning = page.locator(
            '[data-testid="category-delete-warning-dialog"]'
        )
        await warning.wait_for()
        warning_text = await warning.inner_text()
        assert "subcategory" in warning_text.lower(), warning_text
        assert "Projects" in warning_text, warning_text
        assert "1 note" in warning_text, warning_text

        await page.locator(
            '[data-testid="category-delete-warning-continue"]'
        ).click()
        await page.locator('[data-testid="delete-choice-dialog"]').wait_for()
        await page.locator('[data-testid="delete-choice-trash"]').click()
        await page.locator('[data-testid="recent-action-pill"]').wait_for()

        trashed = await wait_for_lifecycle(
            page, target["id"], "deleted_at", should_be_set=True
        )
        assert trashed.get("category_path") == ["Work", "Projects"], (
            f"Trash unexpectedly rewrote the nested category path: {trashed!r}"
        )
        settings_after_trash = await read_settings(page)
        assert ["Work", "Projects"] not in settings_after_trash.get(
            "pinned_subcategory_paths", []
        ), (
            "Deleting the pinned subcategory did not remove its pinned shortcut: "
            f"{settings_after_trash!r}"
        )

        # Undo must restore both the note lifecycle and its pinned shortcut.
        await page.locator('[data-testid="recent-action-undo"]').click()
        restored = await wait_for_lifecycle(
            page, target["id"], "deleted_at", should_be_set=False
        )
        assert restored.get("archived_at") in (None, ""), (
            f"Undo left the nested note archived: {restored!r}"
        )
        assert restored.get("category_path") == ["Work", "Projects"], (
            f"Undo did not preserve the original nested category path: {restored!r}"
        )
        settings_after_undo = await read_settings(page)
        assert ["Work", "Projects"] in settings_after_undo.get(
            "pinned_subcategory_paths", []
        ), (
            "Undo did not restore the pinned subcategory shortcut: "
            f"{settings_after_undo!r}"
        )

        # The pinned rail is user-collapsed by default. Open it on the next
        # mount and verify the restored shortcut is visible in the real UI.
        await page.evaluate("localStorage.setItem('ir_pinned_subs_open', '1')")
        await page.reload(wait_until="domcontentloaded")
        await page.locator('[data-testid="notes-grouped"]').wait_for(timeout=30000)
        await page.locator('[data-testid="pinned-sub-item-Projects"]').wait_for()
    finally:
        await context.close()


async def test_note_added_while_delete_choice_is_open_requires_refreshed_confirmation(
    browser, base_url: str
) -> None:
    original = make_note(
        "browser-category-choice-original", "Original chooser note", "Projects"
    )
    context, page = await prepare_page(browser, base_url, [original])
    try:
        await open_category_delete_warning(page, "Projects")
        await page.locator('[data-testid="delete-choice-dialog"]').wait_for()

        # A second real app tab adds a note after the warning was confirmed
        # and while the Archive/Trash chooser is open. The final action must
        # refresh membership rather than silently act on the old ID snapshot.
        concurrent_page = await context.new_page()
        await concurrent_page.goto(
            f"{base_url}/?screenshot=1", wait_until="domcontentloaded"
        )
        await concurrent_page.locator('[data-testid="notes-grouped"]').wait_for(
            timeout=30000
        )
        await concurrent_page.locator('[data-testid="fab-add-note"]').click()
        await concurrent_page.locator('[data-testid="note-modal-dialog"]').wait_for()
        await concurrent_page.locator('[data-testid="note-title-input"]').fill(
            "Added while chooser is open"
        )
        await concurrent_page.locator('[data-testid="category-path-toggle"]').click()
        await concurrent_page.locator('[data-testid="category-path-add"]').click()
        await concurrent_page.locator('[data-testid="category-path-input-0"]').fill(
            "Projects"
        )
        await concurrent_page.locator('[data-testid="category-path-input-0"]').press(
            "Tab"
        )
        await concurrent_page.locator('[data-testid="note-modal-save"]').click()
        await concurrent_page.locator('[data-testid="note-modal-dialog"]').wait_for(
            state="hidden"
        )

        added = await page.evaluate(
            """async ({ databaseName, title }) => {
              const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open(databaseName);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              const notes = await new Promise((resolve, reject) => {
                const tx = db.transaction("notes", "readonly");
                const request = tx.objectStore("notes").getAll();
                request.onsuccess = () => resolve(request.result || []);
                request.onerror = () => reject(request.error);
              });
              db.close();
              return notes.find(note => note.title === title) || null;
            }""",
            {
                "databaseName": DATABASE_NAME,
                "title": "Added while chooser is open",
            },
        )
        assert added and added.get("category_path") == ["Projects"], (
            f"Concurrent app tab did not persist the new category note: {added!r}"
        )

        await page.locator('[data-testid="delete-choice-trash"]').click()

        warning = page.locator('[data-testid="category-delete-warning-dialog"]')
        await warning.wait_for(state="visible")
        warning_text = await warning.inner_text()
        assert "2 notes" in warning_text, (
            f"Warning did not refresh after chooser-time addition: {warning_text!r}"
        )
        await page.locator(
            '[data-testid="delete-choice-dialog"]'
        ).wait_for(state="hidden")

        unchanged_original = await read_note(page, original["id"])
        unchanged_added = await read_note(page, added["id"])
        assert unchanged_original and not unchanged_original.get("deleted_at"), (
            f"Original note was trashed before refreshed confirmation: {unchanged_original!r}"
        )
        assert unchanged_added and not unchanged_added.get("deleted_at"), (
            f"Newly added note was trashed before refreshed confirmation: {unchanged_added!r}"
        )
    finally:
        await context.close()


async def test_note_moved_out_while_warning_is_open_is_not_deleted(
    browser, base_url: str
) -> None:
    target = make_note(
        "browser-category-moved-out-during-warning",
        "Moved out during warning",
        "Projects",
    )
    context, page = await prepare_page(browser, base_url, [target])
    try:
        await page.locator('[data-testid="category-toggle-Projects"]').click()
        await page.locator('[data-testid="category-delete-Projects"]').click()
        warning = page.locator('[data-testid="category-delete-warning-dialog"]')
        await warning.wait_for()

        # A warning is a modal, so perform the concurrent edit in a second
        # real app tab sharing this browser context and IndexedDB database.
        # The original tab keeps its warning open with the earlier snapshot.
        edit_page = await context.new_page()
        await edit_page.goto(f"{base_url}/?screenshot=1", wait_until="domcontentloaded")
        await edit_page.locator('[data-testid="notes-grouped"]').wait_for(timeout=30000)
        await edit_page.locator('[data-testid="category-group-Projects"]').wait_for(timeout=30000)
        # Wait until the app is interactive before opening either accordion.
        await edit_page.locator("#ir-boot-splash").wait_for(
            state="hidden", timeout=30000
        )
        # Each tab starts with category accordions collapsed by default.
        category_toggle = edit_page.locator('[data-testid="category-toggle-Projects"]')
        await category_toggle.click()
        await category_toggle.wait_for(state="visible")
        await edit_page.wait_for_function(
            """() => document.querySelector(
              '[data-testid="category-toggle-Projects"]'
            )?.getAttribute("aria-expanded") === "true" """
        )
        await edit_page.locator('[data-testid="category-children-Projects"]').wait_for(
            state="visible", timeout=10000
        )
        edit_button = edit_page.locator(
            f'[data-testid="accordion-edit-{target["id"]}"]'
        )
        # The category accordion is open, but each note has its own
        # collapsed accordion. Expand the note row before looking for Edit.
        await edit_page.locator(
            f'[data-testid="accordion-note-title-{target["id"]}"]'
        ).click()
        try:
            await edit_button.wait_for(state="visible", timeout=10000)
        except Exception as error:
            diagnostic = await edit_page.evaluate(
                """({ noteId }) => {
                  const group = document.querySelector(
                    '[data-testid="category-group-Projects"]'
                  );
                  const note = document.querySelector(
                    '[data-testid="accordion-note-' + noteId + '"]'
                  );
                  return {
                    groupText: group?.innerText ?? null,
                    groupHtml: group?.innerHTML?.slice(0, 5000) ?? null,
                    notePresent: Boolean(note),
                    noteText: note?.innerText ?? null,
                    editCount: document.querySelectorAll(
                      '[data-testid="accordion-edit-' + noteId + '"]'
                    ).length,
                    bodyText: document.body.innerText.slice(0, 5000),
                  };
                }""",
                {"noteId": target["id"]},
            )
            raise AssertionError(
                "Second-tab note Edit control did not appear; "
                f"diagnostic={diagnostic!r}"
            ) from error
        await edit_button.click()
        await edit_page.locator('[data-testid="note-modal-dialog"]').wait_for()
        await edit_page.locator('[data-testid="category-path-toggle"]').click()
        await edit_page.locator('[data-testid="category-path-input-0"]').fill("Personal")
        await edit_page.locator('[data-testid="category-path-input-0"]').press("Tab")
        await edit_page.locator('[data-testid="note-modal-save"]').click()
        await edit_page.locator('[data-testid="note-modal-dialog"]').wait_for(state="hidden")
        moved = await wait_for_lifecycle(
            page, target["id"], "deleted_at", should_be_set=False
        )
        assert moved.get("category_path") == ["Personal"], (
            f"Real app edit did not move the note to Personal: {moved!r}"
        )

        await page.locator(
            '[data-testid="category-delete-warning-continue"]'
        ).click()

        # A changed membership set must refresh the warning and require a
        # second confirmation. It must not silently open the destructive
        # Archive/Trash chooser using the stale one-note snapshot. The dialog
        # was already visible before Continue, so wait for its rendered count
        # to change rather than waiting for visibility a second time.
        await page.wait_for_function(
            """() => {
              const dialog = document.querySelector(
                '[data-testid="category-delete-warning-dialog"]'
              );
              return dialog?.innerText.includes("You are about to trash 0 notes");
            }""",
            timeout=10000,
        )
        warning_text = await warning.inner_text()
        assert "You are about to trash 0 notes" in warning_text, (
            f"Warning did not refresh its count after the note moved out: {warning_text!r}"
        )
        assert not await page.locator(
            '[data-testid="delete-choice-dialog"]'
        ).is_visible(), "Stale confirmation unexpectedly opened the Archive/Trash chooser"

        unchanged = await wait_for_lifecycle(
            page, target["id"], "deleted_at", should_be_set=False
        )
        assert unchanged.get("category_path") == ["Personal"], (
            "Category deletion affected a note that had already moved to an "
            f"unrelated category: {unchanged!r}"
        )
    finally:
        await context.close()



async def test_legacy_category_trash_preserves_permanent_id_hierarchy(
    browser, base_url: str
) -> None:
    target = make_note(
        "browser-legacy-delete-hierarchy-isolation",
        "Legacy category deletion target",
        "Projects",
    )
    now = now_iso()
    main_node = {
        "id": "permanent-main",
        "type": "M",
        "name": "Permanent Main",
        "parent_id": None,
        "children_ids": ["permanent-level"],
        "position": 0,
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
    level_node = {
        **main_node,
        "id": "permanent-level",
        "type": "L",
        "name": "Permanent Level",
        "parent_id": "permanent-main",
        "children_ids": [],
    }
    hierarchy_data = {
        "version": 1,
        "hierarchy": {
            "version": 1,
            "root_ids": ["permanent-main"],
            "nodes": {
                "permanent-main": main_node,
                "permanent-level": level_node,
            },
        },
        "trash": [],
    }
    context, page = await prepare_page(
        browser, base_url, [target], hierarchy_data=hierarchy_data, view_mode="icon"
    )
    try:
        before = await read_hierarchy_data(page)
        assert before == hierarchy_data, (
            f"Permanent-ID hierarchy fixture did not persist exactly: {before!r}"
        )

        await open_category_delete_warning(page, "Projects")
        await page.locator('[data-testid="delete-choice-trash"]').click()
        await page.locator('[data-testid="recent-action-pill"]').wait_for()

        trashed = await wait_for_lifecycle(
            page, target["id"], "deleted_at", should_be_set=True
        )
        assert trashed.get("category_path") == ["Projects"], (
            f"Legacy category Trash unexpectedly rewrote category_path: {trashed!r}"
        )

        after = await read_hierarchy_data(page)
        assert after == before, (
            "Legacy category Trash changed the separate permanent-ID hierarchy "
            f"record. Before={before!r}; after={after!r}"
        )

        await page.reload(wait_until="domcontentloaded")
        # The only active note was just moved to Trash, so Home correctly
        # renders its empty state instead of the grouped Grid View wrapper.
        await page.locator('[data-testid="empty-state-glyph"]').wait_for(timeout=30000)
        after_reload = await read_hierarchy_data(page)
        assert after_reload == before, (
            "Permanent-ID hierarchy changed or disappeared after app reload: "
            f"{after_reload!r}"
        )
    finally:
        await context.close()


async def test_fresh_install_creates_first_main_category_through_home_ui(
    browser, base_url: str
) -> None:
    context = await browser.new_context(service_workers="block")
    page = await context.new_page()

    async def block_non_local_requests(route):
        request_host = urlparse(route.request.url).hostname
        if request_host in ("127.0.0.1", "localhost", "::1"):
            await route.continue_()
        else:
            await route.abort()

    await context.route("**/*", block_non_local_requests)
    try:
        # Start with a genuinely fresh hierarchy store. The first navigation
        # creates the app's IndexedDB stores; the fixture then clears every
        # relevant store and deliberately leaves hierarchy_data absent.
        await page.goto(f"{base_url}/?screenshot=1", wait_until="domcontentloaded")
        await page.locator('[data-testid="empty-state-glyph"], [data-testid="notes-grouped-permanent-hierarchy"]').first.wait_for(timeout=30000)

        await page.evaluate(
            """async ({ databaseName }) => {
              const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open(databaseName);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              const requiredStores = ["notes", "settings", "metadata", "hierarchy"];
              for (const name of requiredStores) {
                if (!db.objectStoreNames.contains(name)) {
                  db.close();
                  throw new Error("Missing required IndexedDB store: " + name);
                }
              }
              await new Promise((resolve, reject) => {
                const tx = db.transaction(requiredStores, "readwrite");
                for (const name of requiredStores) tx.objectStore(name).clear();
                tx.objectStore("settings").put({
                  id: "app_settings",
                  theme_preference: "dark",
                  theme_chooser_seen: true,
                  tour_completed: true,
                  quick_access_wizard_seen: true,
                  category_tree: {},
                  view_mode: "list",
                  sort_by: "newest",
                  trash_retention_days: 7,
                  pinned_subcategory_paths: [],
                }, "app_settings");
                tx.objectStore("metadata").put(true, "migrated_from_backend");
                tx.oncomplete = resolve;
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error || new Error("Fresh-install fixture aborted"));
              });
              db.close();
            }""",
            {"databaseName": DATABASE_NAME},
        )

        assert await read_hierarchy_data(page) is None, (
            "Fresh-install fixture unexpectedly contains hierarchy_data before reload"
        )

        await page.reload(wait_until="domcontentloaded")
        await page.locator(
            '[data-testid="notes-grouped-permanent-hierarchy"]'
        ).wait_for(timeout=30000)

        initial = await read_hierarchy_data(page)
        assert initial == {
            "version": 1,
            "hierarchy": {"version": 1, "root_ids": [], "nodes": {}},
            "trash": [],
        }, f"First-run initialization did not persist the valid empty hierarchy: {initial!r}"

        await page.locator(
            '[data-testid="hierarchy-create-main-category"]'
        ).click()
        editor = page.locator('[data-testid="hierarchy-create-editor-root"]')
        await editor.wait_for()
        await page.locator('[data-testid="hierarchy-editor-name"]').fill(
            "First Main Category"
        )
        await editor.get_by_role("button", name="Save").click()

        await page.get_by_text("First Main Category", exact=True).wait_for(timeout=10000)
        saved = await read_hierarchy_data(page)
        root_ids = saved["hierarchy"]["root_ids"]
        assert len(root_ids) == 1, f"Expected exactly one new Main Category: {saved!r}"
        node_id = root_ids[0]
        assert saved["hierarchy"]["nodes"][node_id]["name"] == "First Main Category", (
            f"First Main Category was not saved under its permanent ID: {saved!r}"
        )
        assert saved["hierarchy"]["nodes"][node_id]["type"] == "M", (
            f"First Home-created item was not a Main Category: {saved!r}"
        )

        # A full page reload must render the saved category from IndexedDB.
        await page.reload(wait_until="domcontentloaded")
        await page.locator(
            '[data-testid="notes-grouped-permanent-hierarchy"]'
        ).wait_for(timeout=30000)
        await page.locator(f'[data-testid="home-hierarchy-node-{node_id}"]').wait_for(
            timeout=10000
        )
        reloaded = await read_hierarchy_data(page)
        assert reloaded == saved, (
            "Reload changed or lost the first Main Category: "
            f"before={saved!r}; after={reloaded!r}"
        )
    finally:
        await context.close()


async def test_concurrent_first_run_initialization_preserves_other_tab_category(
    browser, base_url: str
) -> None:
    """A second tab's first-run initializer must not overwrite a category committed by the first tab."""
    context = await browser.new_context(service_workers="block")
    first_tab = await context.new_page()

    async def block_non_local_requests(route):
        request_host = urlparse(route.request.url).hostname
        if request_host in ("127.0.0.1", "localhost", "::1"):
            await route.continue_()
        else:
            await route.abort()

    await context.route("**/*", block_non_local_requests)
    second_tab = None
    lock_task = None
    try:
        await first_tab.goto(f"{base_url}/?screenshot=1", wait_until="domcontentloaded")
        await first_tab.locator(
            '[data-testid="empty-state-glyph"], [data-testid="notes-grouped-permanent-hierarchy"]'
        ).first.wait_for(timeout=30000)

        # Remove the first tab's initial empty record. It remains open, while
        # the second tab performs a fresh first-run read and initialization.
        await first_tab.evaluate(
            """async ({ databaseName }) => {
              const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open(databaseName);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              await new Promise((resolve, reject) => {
                const tx = db.transaction("hierarchy", "readwrite");
                tx.objectStore("hierarchy").clear();
                tx.oncomplete = resolve;
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error || new Error("Could not clear first-run fixture"));
              });
              db.close();
            }""",
            {"databaseName": DATABASE_NAME},
        )

        timestamp = now_iso()
        category_record = {
            "version": 1,
            "hierarchy": {
                "version": 1,
                "root_ids": ["race-main"],
                "nodes": {
                    "race-main": {
                        "id": "race-main",
                        "type": "M",
                        "name": "Category Created in First Tab",
                        "parent_id": None,
                        "children_ids": [],
                        "position": 0,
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
                        "created_at": timestamp,
                        "updated_at": timestamp,
                    }
                },
            },
            "trash": [],
        }

        # Hold a real IndexedDB write transaction while the second tab reaches
        # its own initializeHierarchyDataIfAbsent() read/write transaction.
        lock_task = asyncio.create_task(
            first_tab.evaluate(
                """async ({ databaseName, categoryRecord }) => {
                  const db = await new Promise((resolve, reject) => {
                    const request = indexedDB.open(databaseName);
                    request.onsuccess = () => resolve(request.result);
                    request.onerror = () => reject(request.error);
                  });
                  const tx = db.transaction("hierarchy", "readwrite");
                  const store = tx.objectStore("hierarchy");
                  window.__releaseFirstRunRaceLock = false;
                  window.__firstRunRaceLockReady = false;

                  const completed = new Promise((resolve, reject) => {
                    tx.oncomplete = () => {
                      db.close();
                      resolve();
                    };
                    tx.onerror = () => reject(tx.error);
                    tx.onabort = () => reject(tx.error || new Error("First-tab race transaction aborted"));
                  });

                  const keepTransactionActive = () => {
                    const request = store.get("__first_run_race_lock__");
                    request.onsuccess = () => {
                      if (window.__releaseFirstRunRaceLock) {
                        // The first tab commits its category before the
                        // second tab's queued initializer can acquire the lock.
                        store.put(categoryRecord, "hierarchy_data");
                      } else {
                        keepTransactionActive();
                      }
                    };
                    request.onerror = () => tx.abort();
                  };

                  keepTransactionActive();
                  window.__firstRunRaceLockReady = true;
                  await completed;
                }""",
                {"databaseName": DATABASE_NAME, "categoryRecord": category_record},
            )
        )
        await first_tab.wait_for_function(
            "window.__firstRunRaceLockReady === true", timeout=10000
        )

        second_tab = await context.new_page()
        await second_tab.add_init_script(
            """(() => {
              const originalTransaction = IDBDatabase.prototype.transaction;
              IDBDatabase.prototype.transaction = function(storeNames, mode, options) {
                const names = Array.isArray(storeNames) ? storeNames : [storeNames];
                if (names.includes("hierarchy") && mode === "readwrite") {
                  window.__secondTabRequestedHierarchyWrite = true;
                }
                return originalTransaction.call(this, storeNames, mode, options);
              };
            })();"""
        )
        await second_tab.goto(f"{base_url}/?screenshot=1", wait_until="domcontentloaded")
        await second_tab.wait_for_function(
            "window.__secondTabRequestedHierarchyWrite === true", timeout=30000
        )

        # The second tab's initializer is queued behind the active transaction.
        # Once the first tab commits its category, the initializer must read
        # and preserve that record instead of replacing it with an empty tree.
        await first_tab.evaluate("window.__releaseFirstRunRaceLock = true")
        await lock_task
        lock_task = None

        await second_tab.locator(
            '[data-testid="notes-grouped-permanent-hierarchy"]'
        ).wait_for(timeout=30000)
        await second_tab.get_by_text(
            "Category Created in First Tab", exact=True
        ).wait_for(timeout=10000)

        persisted = await read_hierarchy_data(second_tab)
        assert persisted == category_record, (
            "Second-tab first-run initialization overwrote or changed the "
            f"category committed by the first tab. Expected={category_record!r}; "
            f"actual={persisted!r}"
        )
        print(
            "PASS: concurrent second-tab first-run initialization preserves "
            "the Main Category committed by the first tab"
        )
    finally:
        if lock_task is not None and not lock_task.done():
            try:
                await first_tab.evaluate("window.__releaseFirstRunRaceLock = true")
                await lock_task
            except Exception:
                lock_task.cancel()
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
            await test_fresh_install_creates_first_main_category_through_home_ui(
                browser, base_url
            )
            print("PASS: fresh install initializes an empty hierarchy; first Main Category saves through Home UI and survives reload")
            await test_concurrent_first_run_initialization_preserves_other_tab_category(
                browser, base_url
            )
            await test_archive_and_undo_preserve_newer_edits(browser, base_url)
            print("PASS: category Archive persists; unrelated notes remain untouched; Undo preserves newer edits")
            await test_archive_subcategory_includes_deep_descendants_and_undo_restores_paths(
                browser, base_url
            )
            print("PASS: archiving a subcategory archives direct and deep descendants only; Undo restores paths")
            await test_trash_persists_in_indexeddb(browser, base_url)
            print("PASS: category Trash persists in IndexedDB without rewriting category_path")
            await test_legacy_category_trash_preserves_permanent_id_hierarchy(browser, base_url)
            print("PASS: legacy category Trash leaves permanent-ID hierarchy data unchanged")
            await test_category_delete_write_failure_aborts_atomically(browser, base_url)
            print("PASS: category write failure aborts atomically; no partial Trash or Undo action is reported")
            await test_category_delete_includes_note_added_while_warning_is_open(browser, base_url)
            print("PASS: category deletion includes notes added while its warning is open")
            await test_note_added_while_delete_choice_is_open_requires_refreshed_confirmation(browser, base_url)
            print("PASS: chooser-time category additions refresh the warning and require confirmation")
            await test_note_moved_out_while_warning_is_open_is_not_deleted(browser, base_url)
            print("PASS: category deletion leaves notes moved out while its warning is open untouched")
            await test_move_subcategory_to_uncategorized_and_undo_restores_pins(
                browser, base_url
            )
            print("PASS: Move to Uncategorized and Undo restore the pinned subcategory in IndexedDB and UI")
            await test_delete_subcategory_includes_deep_descendants_and_undo_restores_paths(
                browser, base_url
            )
            print("PASS: deleting a subcategory moves direct and deep descendants only; Undo restores paths and pin")
            await test_trash_subcategory_includes_deep_descendants_and_undo_restores_paths(
                browser, base_url
            )
            print("PASS: trashing a subcategory moves direct and deep descendants only; Undo restores paths and pin")
            await test_empty_category_pin_cleanup_and_undo(browser, base_url)
            print("PASS: empty category pin cleanup is reversible through the real NotesApp UI and IndexedDB")
            await test_pinned_subcategory_remains_deletable(browser, base_url)
            print("PASS: pinned subcategory remains in its hierarchy and opens the correct delete warning and chooser")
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