import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import "@/App.css";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { format, isToday, isThisWeek, isThisMonth, parseISO } from "date-fns";
import { DragDropContext, Droppable, Draggable } from "@hello-pangea/dnd";
import jsPDF from "jspdf";
import { saveAs } from "file-saver";
import { v4 as uuidv4 } from "uuid";
import * as chrono from "chrono-node";
import {
  Plus, Settings, ExternalLink, Sun, Moon,
  Download, Pin, Package, CalendarDays, Archive, ChevronDown, X,
  NotebookPen,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

import StorageService from "./storage/storageService";
import { CLEAR_ALL_DATA_FAILURE_MESSAGE } from "./storage/clearAllDataMessages";
import notificationService, { isInFocusWindow } from "./notifications/notificationService";
import NoteTile from "./components/NoteTile";
import AccordionBody from "./components/AccordionBody";
// ─────────────────────────────────────────────────────────────────────
// 🔒 LOCKED — approved Grid-View accordion timing (2026-09-17)
//
// User-approved values after live tuning. Slower than List View's
// 220 ms because Grid tiles have heavier paint work (gradients,
// icons, images) and need a longer curve to feel smooth.
//
//   OPEN  = 360 ms
//   CLOSE = 400 ms
//   ease  = shared cubic-bezier(0.22, 1, 0.36, 1) from AccordionBody
//
// DO NOT change these values. List View still uses AccordionBody's
// default 220 ms via the locked constant in AccordionBody.jsx.
// ─────────────────────────────────────────────────────────────────────
const GRID_ACCORDION_OPEN_MS = 360;
const GRID_ACCORDION_CLOSE_MS = 400;
import SortableTileGrid from "./components/SortableTileGrid";
import SortableTilesProvider from "./components/SortableTilesProvider";
import { haptic } from "./utils/haptic";
import { presetForIcon } from "./data/quickAddTemplates";
import useLanguageSuggest from "./i18n/useLanguageSuggest";
import CategoryHeader from "./notes/CategoryHeader";
import AppHeader from "./notes/AppHeader";
import InstallPrompt from "./notes/InstallPrompt";
import { QuickGuideProvider, QuickGuideModal } from "./quickguide";
import WeeklyDigest from "./notes/WeeklyDigest";
import AppSearchBar from "./notes/AppSearchBar";
import { useEffectiveGridColumns } from "./notes/TilesColumnsButton";
import FeaturedTipStrip from "./notes/FeaturedTipStrip";
import UpcomingAlarmsRail from "./notes/UpcomingAlarmsRail";
import AppModals from "./notes/AppModals";
import ThemeChooserModal from "./onboarding/ThemeChooserModal";
import { brightnessToText, brightnessToBg } from "./notes/BrightnessSliders";
import { isScreenshotMode } from "./utils/screenshotMode";
import { TILE_PACKS } from "./data/tilePacks";
import useBulkActions from "./hooks/useBulkActions";
import useAutoLock from "./security/useAutoLock";
import SecurityService from "./security/SecurityService";
import { SUPPORTED_LANGUAGES } from "./i18n";
import { maybeShowWeeklyRecap } from "./utils/weeklyRecap";
import { maybeShowWeeklyChoreSummary } from "./utils/weeklyChoreSummary";
import { maybeShowPantryAlerts } from "./utils/pantryAlerts";
import { maybeShowStreakRecoveryNudge } from "./utils/streakRecoveryNudge";
import { maybeOfferYearWrap } from "./utils/yearWrapOffer";

import { NOTE_COLORS, DEFAULT_TEMPLATES } from "./notes/constants";
import AccordionNoteItem from "./notes/AccordionNoteItem";
import { getPinnedHierarchyOpenKeys, getPinnedSubcategoryBuckets } from "./notes/pinnedSubcategoryHelpers";
import { categoryPathKey, createEmptyCategoryRemovalUndoAction } from "./notes/categoryDeletionHelpers";
import { removePinnedRefsForPath, restorePinnedRefs } from "./notes/categoryDeletionHelpers";
import { applyStoredNoteLifecycle, getCurrentNoteIdsUnderCategoryPath, hasSameNoteIdMembership, moveStoredNotesToUncategorized, restoreStoredNoteCategories, restoreStoredNoteLifecycles } from "./notes/categoryDeletionStorage";
import { continueCategoryWarning } from "./notes/categoryDeletionConfirmation";
import { recoverCategoryLifecycleFailure } from "./notes/categoryLifecycleRecovery";
import { routeCategoryDeleteToChoice } from "./notes/categoryDeletionRouting";
import PinnedSubcategoryShortcut from "./notes/PinnedSubcategoryShortcut";
import PinnedHierarchyShortcut from "./hierarchy/PinnedHierarchyShortcut";
import CategoryGroup from "./notes/CategoryGroup";
import { useSavedHierarchyRenderData } from "./hierarchy/useSavedHierarchyRenderData";
import { buildHomeHierarchyRenderData } from "./hierarchy/homeHierarchyRenderAdapter";
import { shouldUsePermanentHomeHierarchy } from "./hierarchy/homeHierarchyRendererSelection";
import HomeHierarchyIntegration from "./hierarchy/HomeHierarchyIntegration";
import HierarchyTrashModal from "./hierarchy/HierarchyTrashModal";
import { performHierarchyTrashAction } from "./hierarchy/hierarchyTrashActions";
import { buildHierarchyGlitchContext } from "./hierarchy/hierarchyGlitchContext";
import PhotoLightbox from "./components/PhotoLightbox";
import YearlyWrapStoryModal from "./components/YearlyWrapStoryModal";
import { KIOSK_MODE_KEY } from "./notes/RestaurantsGaloreDashboardModal";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;

/**
 * Root Notes App (routed at `/`).
 * Owns app-wide state and orchestrates the extracted view/modal components
 * living in ./notes/*.
 */
export default function NotesApp() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  // Suggest device language on first launch (once per device)
  useLanguageSuggest();
  // Data
  const [notes, setNotes] = useState([]);
  const [settings, setSettings] = useState(null);
  const [templates, setTemplates] = useState(DEFAULT_TEMPLATES);
  const [categories, setCategories] = useState({});
  // Independent permanent-ID hierarchy state. Home rendering uses it only
  // when a saved hierarchy tree exists; legacy rendering remains the fallback.
  const savedHierarchyRenderData = useSavedHierarchyRenderData(undefined, notes);
  const [storageInfo, setStorageInfo] = useState(null);
  const [loading, setLoading] = useState(true);

  // UI state
  const [sortBy, setSortBy] = useState("newest");
  const [filterBy, setFilterBy] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTag, setActiveTag] = useState(null);
  const [groupByCategory, setGroupByCategory] = useState(true);
  const [isDark, setIsDark] = useState(true);
  const [viewMode, setViewMode] = useState("list");        // 'list' | 'icon'
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false); // legacy flag, no longer used
  // Hierarchy Jump filter — when set (array of trimmed path segments)
  // Home only shows notes whose category_path starts with this prefix.
  // Fired from long-press on the blue tree icon in category rows.
  const [activePathFilter, setActivePathFilter] = useState(null);
  const [pendingHierarchyScrollPath, setPendingHierarchyScrollPath] = useState(null);
  
  // Hierarchy Accordion Redesign — path restoration and highlight tracking
  // When returning from Edit Text, restore which accordions were open and scroll position
  const [hierarchyOpenPaths, setHierarchyOpenPaths] = useState(new Set());
  const [hierarchyScrollPosition, setHierarchyScrollPosition] = useState(0);
  useEffect(() => {
    if (!pendingHierarchyScrollPath) return;
    const targetKey = pendingHierarchyScrollPath.join("\u241E");
    const target = Array.from(document.querySelectorAll("[data-hierarchy-path]"))
      .find((element) => element.getAttribute("data-hierarchy-path") === targetKey);
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setPendingHierarchyScrollPath(null);
  }, [pendingHierarchyScrollPath, activePathFilter, hierarchyOpenPaths]);

  const hierarchyScrollRef = useRef(null);
  
  // Track newly created items for animated border highlight
  const [highlightNoteId, setHighlightNoteId] = useState(null);
  const [highlightCategoryPath, setHighlightCategoryPath] = useState(null);

  // Modals
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [editingNote, setEditingNote] = useState(null);
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [calculatorCallback, setCalculatorCallback] = useState(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [sharingNote, setSharingNote] = useState(null);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [storageCleanupOpen, setStorageCleanupOpen] = useState(false);
  const [storageCleanupSmart, setStorageCleanupSmart] = useState(false);
  const [fullScreenNote, setFullScreenNote] = useState(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [tilePacksOpen, setTilePacksOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [kidModeOpen, setKidModeOpen] = useState(false);
  const [shoppingModeOpen, setShoppingModeOpen] = useState(false);
  const [tripJournalOpen, setTripJournalOpen] = useState(false);
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const [mealPlannerOpen, setMealPlannerOpen] = useState(false);
  const [pantryOpen, setPantryOpen] = useState(false);
  const [restaurantsGaloreOpen, setRestaurantsGaloreOpen] = useState(false);
  const [restaurantDirectoryOpen, setRestaurantDirectoryOpen] = useState(false);
  const [restaurantMenusOpen, setRestaurantMenusOpen] = useState(false);
  const [restaurantMealsOpen, setRestaurantMealsOpen] = useState(false);
  const [restaurantOrdersOpen, setRestaurantOrdersOpen] = useState(false);
  // Optional filter passed to the Orders modal — set by the sparkline tap.
  const [restaurantOrdersInitialMonth, setRestaurantOrdersInitialMonth] = useState(null);
  // Wall Mode / Kiosk — the fullscreen Photo Journal slideshow launched on
  // cold-start when localStorage[KIOSK_MODE_KEY] is "1".
  const [kioskImages, setKioskImages] = useState([]);
  const [kioskOpen, setKioskOpen] = useState(false);
  // Year Wrap Story — auto-offered on new-year cold-start (via toast action
  // dispatching `rg:open-year-wrap`).
  const [yearWrapOpen, setYearWrapOpen] = useState(null);
  const [restaurantSpendingOpen, setRestaurantSpendingOpen] = useState(false);
  const [restaurantCouponsOpen, setRestaurantCouponsOpen] = useState(false);
  const [restaurantReviewsOpen, setRestaurantReviewsOpen] = useState(false);
  const [restaurantDeliveryOpen, setRestaurantDeliveryOpen] = useState(false);
  const [restaurantStaffOpen, setRestaurantStaffOpen] = useState(false);
  const [restaurantWishlistOpen, setRestaurantWishlistOpen] = useState(false);
  const [restaurantPhotosOpen, setRestaurantPhotosOpen] = useState(false);
  const [restaurantVoiceOpen, setRestaurantVoiceOpen] = useState(false);
  const [restaurantSearchOpen, setRestaurantSearchOpen] = useState(false);
  const [restaurantBeveragesOpen, setRestaurantBeveragesOpen] = useState(false);
  const [restaurantDessertsOpen, setRestaurantDessertsOpen] = useState(false);
  const [restaurantAIOpen, setRestaurantAIOpen] = useState(false);
  const [restaurantBackupOpen, setRestaurantBackupOpen] = useState(false);
  const [restaurantSmartOpen, setRestaurantSmartOpen] = useState(false);
  const [restaurantRecipesOpen, setRestaurantRecipesOpen] = useState(false);
  const [restaurantFamilyOpen, setRestaurantFamilyOpen] = useState(false);
  const [restaurantShoppingOpen, setRestaurantShoppingOpen] = useState(false);
  const [restaurantMealPlanOpen, setRestaurantMealPlanOpen] = useState(false);
  const [floatingCalendarOpen, setFloatingCalendarOpen] = useState(false);
  const [languagePickerOpen, setLanguagePickerOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [organizationOpen, setOrganizationOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [themeChooserOpen, setThemeChooserOpen] = useState(false);
  const [clearStep, setClearStep] = useState(0); // 0=closed, 1=first confirm, 2=second confirm

  // App-lock (uses SecurityService + visibilitychange)
  const autoLock = useAutoLock();

  // Keep full-screen editor in sync with the notes array
  useEffect(() => {
    if (!fullScreenNote) return;
    const fresh = notes.find(n => n.id === fullScreenNote.id);
    if (!fresh) setFullScreenNote(null);
    else if (fresh.updated_at !== fullScreenNote.updated_at) setFullScreenNote(fresh);
  }, [notes, fullScreenNote]);

  // Cross-component nav — sparkline dots in the Live Stats tile broadcast
  // "rg:open-orders" with the target { year, month }. We open the Orders
  // modal and hand the filter through as `initialMonth`.
  useEffect(() => {
    const onOpenOrders = (e) => {
      const detail = e?.detail || null;
      if (detail && Number.isInteger(detail.year) && Number.isInteger(detail.month)) {
        setRestaurantOrdersInitialMonth({ year: detail.year, month: detail.month });
      } else {
        setRestaurantOrdersInitialMonth(null);
      }
      setRestaurantsGaloreOpen(false);
      setRestaurantOrdersOpen(true);
    };
    window.addEventListener("rg:open-orders", onOpenOrders);
    return () => window.removeEventListener("rg:open-orders", onOpenOrders);
  }, []);

  // Year Wrap — the auto-offer toast dispatches this event when the user
  // taps "View wrap". Also fired by the toast/action inside components.
  useEffect(() => {
    const onOpenYearWrap = (e) => {
      const yr = e?.detail?.year;
      if (Number.isInteger(yr)) setYearWrapOpen(yr);
    };
    window.addEventListener("rg:open-year-wrap", onOpenYearWrap);
    return () => window.removeEventListener("rg:open-year-wrap", onOpenYearWrap);
  }, []);

  // Flip shadcn CSS vars for light mode so all Radix components (Badge, Button
  // variant="outline", Popover, Dialog etc.) render with dark text on light
  // surfaces even when they portal outside the app container.
  useEffect(() => {
    document.body.classList.toggle('nx-light', !isDark);
    return () => document.body.classList.remove('nx-light');
  }, [isDark]);

  // Follow the user's explicit theme choice only. If they've never tapped
  // the sun/moon toggle, we default to DARK mode (Iron Rabbit's brand
  // aesthetic) rather than following the OS `prefers-color-scheme` —
  // several UI surfaces (wallpaper, headers, note tiles) are hard-styled
  // for dark backdrops, so honouring a light OS preference produced
  // hybrid rendering (dark chrome + light-mode text colours on note
  // expands). One source of truth: `settings.theme_preference`.
  useEffect(() => {
    if (!settings) return undefined;
    if (settings.theme_preference) {
      setIsDark(settings.theme_preference === 'dark');
      return undefined;
    }
    // Settings loaded but no explicit preference → force dark default
    // AND surface the one-time Choose-Your-Theme picker (unless
    // already dismissed or `?screenshot=1` is set).
    setIsDark(true);
    if (settings.theme_chooser_seen || isScreenshotMode()) return undefined;
    const t = setTimeout(() => setThemeChooserOpen(true), 400);
    // CRITICAL: return cleanup so that if `settings` changes again
    // before the timeout fires (which happens during load when the
    // settings object is hydrated in phases), we cancel the pending
    // reopen. Without this the modal would reopen after the user hit
    // the X button because a stale timeout was still queued.
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.theme_preference, settings?.theme_chooser_seen, !!settings]);

  // HIERARCHY ACCORDION REDESIGN: Restore scroll position when returning from Edit Text
  useEffect(() => {
    if (!noteModalOpen && hierarchyScrollRef.current && hierarchyScrollPosition > 0) {
      // Delay slightly to ensure DOM has updated
      requestAnimationFrame(() => {
        if (hierarchyScrollRef.current) {
          hierarchyScrollRef.current.scrollTop = hierarchyScrollPosition;
        }
      });
    }
  }, [noteModalOpen, hierarchyScrollPosition]);
  
  // HIERARCHY ACCORDION REDESIGN: Clear highlight when item is selected or panel closes
  useEffect(() => {
    if (highlightNoteId || highlightCategoryPath) {
      // Clear highlights after 8 seconds or when user interacts
      const timer = setTimeout(() => {
        setHighlightNoteId(null);
        setHighlightCategoryPath(null);
      }, 8000);
      return () => clearTimeout(timer);
    }
  }, [highlightNoteId, highlightCategoryPath]);

  const handleThemeChooserPick = async (choice) => {
    setThemeChooserOpen(false);
    const next = { ...(settings || {}), theme_preference: choice, theme_chooser_seen: true };
    await StorageService.saveSettings(next);
    setSettings(next);
    setIsDark(choice === "dark");
  };

  // Uncategorized section collapse — the Uncategorized "Sparkles" header
  // on the home page (grid & list views) is now tappable to fold the
  // notes underneath into the header, matching the behaviour of normal
  // named categories. Persisted per-device in localStorage.
  const [uncategorizedOpen, setUncategorizedOpen] = useState(() => {
    try {
      const v = localStorage.getItem("ir_uncategorized_open");
      return v === null ? true : v === "1";
    } catch { return true; }
  });
  const toggleUncategorized = () => {
    setUncategorizedOpen((v) => {
      const next = !v;
      try { localStorage.setItem("ir_uncategorized_open", next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };
  
  // HIERARCHY ACCORDION REDESIGN: Clear highlight function
  const clearHighlight = () => {
    setHighlightNoteId(null);
    setHighlightCategoryPath(null);
  };
  
  // HIERARCHY ACCORDION REDESIGN: Toggle accordion state (controlled from parent)
  const handleToggleAccordion = useCallback((pathKey) => {
    setHierarchyOpenPaths(prev => {
      const next = new Set(prev);
      if (next.has(pathKey)) {
        next.delete(pathKey);
      } else {
        next.add(pathKey);
      }
      return next;
    });
  }, []);


  // Category/subcategory delete → route through the shared Archive/Trash
  // dialog by collecting every note that lives at or below the target
  // path, then handing the note IDs to setDeleteChoice. Archive keeps
  // them retrievable; Trash queues for permanent removal per retention.
  // Also cleans up any lingering pinned refs for the deleted scope.
  const openDeleteCategoryConfirm = (cat) => {
    routeDeleteToChoice([cat]);
  };
  const openDeleteSubcategoryConfirm = (path) => {
    routeDeleteToChoice(path);
  };
  const categoryDeleteRoutingInFlightRef = useRef(new Set());

  const routeDeleteToChoice = async (rawPath) => {
    const result = await routeCategoryDeleteToChoice({
      storage: StorageService,
      rawPath,
      cleanupPinnedRefs: cleanupPinnedRefsForPath,
      inFlightPaths: categoryDeleteRoutingInFlightRef.current,
    });

    if (result.status === "warning") {
      setCategoryDeleteWarning(result.warning);
      return;
    }

    if (result.status === "empty") {
      // Empty categories still use the existing reversible pin-cleanup Undo.
      toast.success(`"${result.path[result.path.length - 1]}" removed`);
      fetchData();
      const undoAction = createEmptyCategoryRemovalUndoAction(result.path, result.pinSnap);
      if (undoAction) setRecentAction(undoAction);
      return;
    }

    if (result.status === "error" && result.stage === "membership") {
      console.error("Could not refresh notes before opening category deletion warning:", result.error);
      toast.error("Could not verify the category's notes. Please try again.");
      return;
    }

    if (result.status === "error" && result.stage === "cleanup") {
      console.error("Category pin cleanup failed:", result.error);
      toast.error("Could not remove the category's pinned shortcuts. Please try again.");
      fetchData();
    }
  };
  // Remove pin references under a deleted category/subcategory and retain
  // the exact snapshot for the existing Undo action. Read the latest stored
  // settings at action time, then persist only pin-related fields so a stale
  // React render cannot overwrite unrelated settings changed elsewhere.
  const cleanupPinnedRefsForPath = async (path) => {
    let pinSnap = null;
    await StorageService.updateSettingsAtomically((currentSettings) => {
      const { patch, pinSnap: captured } = removePinnedRefsForPath(currentSettings, path);
      pinSnap = captured;
      return patch ? { ...currentSettings, ...patch } : currentSettings;
    });
    return pinSnap;
  };
  // Open state for the three top-level pinned SECTION accordions
  // (Blue tiles, Yellow categories, Green subcategories). Tapping the
  // Pinned header expands/collapses that whole section. Default:
  // closed. Persisted per-device so the choice sticks across reloads.
  const [pinnedTilesSectionOpen, setPinnedTilesSectionOpen] = useState(() => {
    try { return localStorage.getItem("ir_pinned_tiles_open") === "1"; } catch { return false; }
  });
  const [pinnedCatsSectionOpen, setPinnedCatsSectionOpen] = useState(() => {
    try { return localStorage.getItem("ir_pinned_cats_open") === "1"; } catch { return false; }
  });
  const [pinnedSubsSectionOpen, setPinnedSubsSectionOpen] = useState(() => {
    try { return localStorage.getItem("ir_pinned_subs_open") === "1"; } catch { return false; }
  });
  const [pendingPinnedHierarchyNodeId, setPendingPinnedHierarchyNodeId] = useState(null);
  const clearPendingPinnedHierarchyNode = useCallback(() => {
    setPendingPinnedHierarchyNodeId(null);
  }, []);
  const togglePinnedTilesSection = () => {
    setPinnedTilesSectionOpen((v) => {
      const next = !v;
      try { localStorage.setItem("ir_pinned_tiles_open", next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };
  const togglePinnedCatsSection = () => {
    setPinnedCatsSectionOpen((v) => {
      const next = !v;
      try { localStorage.setItem("ir_pinned_cats_open", next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };
  const togglePinnedSubsSection = () => {
    setPinnedSubsSectionOpen((v) => {
      const next = !v;
      try { localStorage.setItem("ir_pinned_subs_open", next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };
  const handleOpenSavedHierarchyPin = useCallback((nodeId) => {
    if (typeof nodeId !== "string" || !nodeId) return;
    setPendingPinnedHierarchyNodeId(nodeId);
    setPinnedSubsSectionOpen(true);
    try { localStorage.setItem("ir_pinned_subs_open", "1"); } catch { /* ignore */ }
  }, []);

  // Q8: Tile Pack accordion — Grid view only. Setting lives at
  // `settings.pack_accordion_mode`: "off" | "open" | "closed". Off keeps the
  // legacy always-visible behaviour; open/closed set the initial fold state
  // and the user can then toggle each pack section individually. Toggle
  // state is persisted per-device in localStorage under "ir_pack_open".
  const [packOpenState, setPackOpenState] = useState(() => {
    try {
      const raw = localStorage.getItem("ir_pack_open");
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  });
  const togglePackOpen = (key) => {
    setPackOpenState((prev) => {
      const currentIsOpen = key in prev
        ? prev[key]
        : ((settings?.pack_accordion_mode || "off") !== "closed");
      const next = { ...prev, [key]: !currentIsOpen };
      try { localStorage.setItem("ir_pack_open", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  const isPackOpen = (key) => {
    if (key in packOpenState) return packOpenState[key];
    return (settings?.pack_accordion_mode || "off") !== "closed";
  };

  // Persist BrightnessSliders values to settings. Called by all three
  // scoped surfaces (Home body, NoteModal quick-text, FullScreenNote
  // expanded-text). Uses a debounce via requestAnimationFrame so drag
  // updates don't hammer StorageService.
  //
  // 🔒 LOCKED (Home Page brightness — flush-on-hide added 2026-02-27 with pw 2020)
  // A pending save is kept in `brightnessSavePending` so we can flush it
  // synchronously when the tab becomes hidden / the page is about to
  // unload — mobile browsers pause `setTimeout` when backgrounded,
  // which used to eat the last slider drag before it reached disk.
  const brightnessSaveTimer = useRef(null);
  const brightnessSavePending = useRef(null); // holds the latest `merged` awaiting save
  const flushBrightnessSave = () => {
    if (brightnessSavePending.current) {
      const pending = brightnessSavePending.current;
      brightnessSavePending.current = null;
      if (brightnessSaveTimer.current) {
        clearTimeout(brightnessSaveTimer.current);
        brightnessSaveTimer.current = null;
      }
      StorageService.saveSettings(pending).catch(() => {});
    }
  };
  const handleBrightnessChange = (next) => {
    const merged = { ...(settings || {}), ui_brightness: next };
    setSettings(merged);
    brightnessSavePending.current = merged;
    if (brightnessSaveTimer.current) clearTimeout(brightnessSaveTimer.current);
    brightnessSaveTimer.current = setTimeout(() => {
      brightnessSavePending.current = null;
      brightnessSaveTimer.current = null;
      StorageService.saveSettings(merged).catch(() => {});
    }, 250);
  };
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") flushBrightnessSave(); };
    const onPageHide = () => flushBrightnessSave();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
      flushBrightnessSave(); // Also flush on component unmount just in case.
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keyboard shortcuts (desktop-only feel): n = new note, / = focus search,
  // g = toggle grid/list. Ignored when a form field is focused.
  useEffect(() => {
    const isFormEl = (el) => {
      if (!el) return false;
      const t = el.tagName;
      return t === "INPUT" || t === "TEXTAREA" || t === "SELECT" || el.isContentEditable;
    };
    const handler = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isFormEl(document.activeElement)) return;
      if (e.key === "n") {
        e.preventDefault();
        setEditingNote(null); setNoteModalOpen(true); haptic("tap");
      } else if (e.key === "/") {
        e.preventDefault();
        const input = document.querySelector('input[placeholder="Search..."]');
        if (input) input.focus();
      } else if (e.key === "g") {
        e.preventDefault();
        handleChangeViewMode(viewMode === "list" ? "icon" : "list"); haptic("tap");
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode]);

  // First-launch Quick Access wizard — opens once when settings load and
  // `quick_access_wizard_seen` is not yet set. Persists the seen flag so
  // subsequent launches skip the prompt. Users can re-open from Settings.
  useEffect(() => {
    if (!settings) return;
    if (settings.quick_access_wizard_seen) return;
    if (isScreenshotMode()) return;  // suppress for App/Play Store screenshot capture
    // Small delay so first-launch tour has priority over the wizard.
    const t = setTimeout(() => setQuickAccessOpen(true), 1200);
    return () => clearTimeout(t);
  }, [settings]);

  // Persist the wizard-seen flag every time the wizard closes.
  const handleCloseQuickAccess = async () => {
    setQuickAccessOpen(false);
    if (settings && !settings.quick_access_wizard_seen) {
      const next = { ...settings, quick_access_wizard_seen: true };
      await StorageService.saveSettings(next);
      setSettings(next);
    }
  };

  // Wire the 90% "Smart Cleanup" toast action to open the Storage Cleanup
  // Wizard in smart-preselect mode. Registered once on mount.
  useEffect(() => {
    let cancelled = false;
    import("./storage/storageWarnings").then((m) => {
      if (cancelled) return;
      m.registerSmartCleanupHandler(() => {
        setStorageCleanupSmart(true);
        setStorageCleanupOpen(true);
      });
    }).catch(() => { /* ignore */ });
    return () => {
      cancelled = true;
      import("./storage/storageWarnings")
        .then((m) => m.registerSmartCleanupHandler(null))
        .catch(() => { /* ignore */ });
    };
  }, []);

  const fetchData = useCallback(async () => {
    try {
      // One-time migration from backend for existing users
      const migration = await StorageService.migrateFromBackend(BACKEND_URL);
      if (migration.migrated && migration.notes > 0) {
        toast.success(`Restored ${migration.notes} notes from server`, { duration: 5000 });
      }

      // CATEGORY TREE: One-time migration to global tree structure
      await StorageService.migrateCategoryTree();

      const [notesData, settingsData, templatesData] = await Promise.all([
        StorageService.getAllNotes(),
        StorageService.getSettings(),
        StorageService.getTemplates(),
      ]);
      // Compute categories inline from the already-loaded notes so we
      // don't spend a second concurrent notesStore.iterate on boot
      // (Repair B: getCategories internally re-iterates the notes
      // store — behaviorally identical grouping performed here, no
      // extra IDB read). Keeps StorageService.getCategories() intact
      // for post-mutation refresh call sites elsewhere.
      const _catAgg = {};
      notesData.forEach(note => {
        const cat = note.category || '';
        const subcat = note.subcategory || '';
        if (cat) {
          if (!_catAgg[cat]) _catAgg[cat] = new Set();
          if (subcat) _catAgg[cat].add(subcat);
        }
      });
      const catsData = {};
      Object.keys(_catAgg).forEach(cat => { catsData[cat] = Array.from(_catAgg[cat]); });
      setNotes(notesData);
      setSettings(settingsData);
      if (settingsData?.view_mode) setViewMode(settingsData.view_mode);
      // Persisted sort mode — restore across reloads so "Custom
      // Priority" (or any other user-picked mode) stays active with
      // its inline rule editor visible. Only accepts known values so
      // legacy data cannot force an invalid mode.
      if (settingsData?.sort_by) {
        const ok = ["custom","priority","newest","oldest","a-z","z-a","recently-viewed","viewed-oldest","recently-edited","edited-oldest","category"];
        if (ok.includes(settingsData.sort_by)) setSortBy(settingsData.sort_by);
      }
      // Apply user-adjusted attachment limits (images/files/MB) at boot
      if (settingsData?.attachment_limits) {
        StorageService.configureAttachmentLimits(settingsData.attachment_limits);
      }
      setCategories(catsData);
      // Storage-info populates fire-and-forget so `navigator.storage
      // .estimate()` — which walks the full origin storage tree and
      // can take 100-800 ms on data-heavy profiles — never blocks
      // the Loading gate. `storageInfo` is only consumed by the
      // Settings modal, which cannot render in the first frame.
      StorageService.getStorageInfo().then(setStorageInfo).catch(() => { /* non-fatal */ });
      // Warn once per session if we're already at 80%+ of device quota
      import("./storage/storageWarnings").then(m => m.checkStorageQuota()).catch(() => {});
      if (templatesData.length > 0) setTemplates(templatesData);

      // First-run tour: show once, when there are no notes AND user has never
      // completed/dismissed the tour. Suppressed by `?screenshot=1`.
      if (settingsData && !settingsData.tour_completed && notesData.length === 0 && !isScreenshotMode()) {
        setTimeout(() => setTourOpen(true), 800);
      }

      // Weekly recap: fires a local notification if it's Sunday & not already
      // sent this week. Silently no-ops otherwise.
      maybeShowWeeklyRecap(notesData);
      maybeShowWeeklyChoreSummary(notesData);
      maybeShowPantryAlerts();
      maybeShowStreakRecoveryNudge();
      maybeOfferYearWrap();

      // Restaurants Galore — run scheduled backup if it's overdue
      // (weekly/monthly per user preference). Silently no-ops otherwise.
      try {
        const { runScheduledBackupIfDue } = await import("./notes/rg/RestaurantWorkspacesP5");
        const result = await runScheduledBackupIfDue();
        if (result?.ran) {
          const suffix = result.encrypted ? " (encrypted)" : "";
          toast.success(`Auto-backup saved to ${result.target}${suffix}`);
        }
      } catch (e) {
        // Non-fatal — user can still back up manually
        console.warn("Auto-backup check failed", e);
      }

      // Wall Mode / Kiosk cold-start — if the user has flipped the toggle in
      // Restaurants Galore, auto-launch the Photo Journal slideshow. Guarded
      // by a session-scoped flag so we only fire once per app cold-start
      // (not on every hot reload or focus event).
      try {
        const kioskOn = localStorage.getItem(KIOSK_MODE_KEY) === "1";
        const alreadyFired = sessionStorage.getItem("iron_rabbit_rg_kiosk_fired_v1") === "1";
        if (kioskOn && !alreadyFired && !isScreenshotMode()) {
          sessionStorage.setItem("iron_rabbit_rg_kiosk_fired_v1", "1");
          // Prefer the "Photo Journal" tile — fall back to any note flagged
          // as a photo_mosaic special action (e.g. Menu Snapshot Gallery).
          const journal =
            notesData.find((n) => n?.title === "Photo Journal" && Array.isArray(n?.attachments) && n.attachments.length > 0) ||
            notesData.find((n) => n?.special_action === "photo_mosaic" && Array.isArray(n?.attachments) && n.attachments.some((a) => (a.type || "").startsWith("image/")));
          const imgs = (journal?.attachments || []).filter((a) => (a.type || "").startsWith("image/"));
          if (imgs.length > 0) {
            setKioskImages(imgs);
            // Small delay so the app has a chance to paint before we cover
            // the whole viewport with the lightbox.
            setTimeout(() => setKioskOpen(true), 400);
          } else {
            toast("Wall Mode is on, but Photo Journal has no photos yet.", {
              description: "Add photos to the Photo Journal tile to fill the slideshow.",
              duration: 4200,
            });
          }
        }
      } catch (e) {
        console.warn("Kiosk auto-launch skipped", e);
      }
    } catch (err) {
      console.error("Error:", err);
      toast.error("Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Handle ?action= URL params from PWA home-screen shortcuts
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const action = params.get("action");
    if (!action) return;
    // Delay slightly so state is ready
    const t = setTimeout(() => {
      if (action === "new-note") { setEditingNote(null); setNoteModalOpen(true); }
      else if (action === "voice-note") { setEditingNote(null); setNoteModalOpen(true); }
      else if (action === "calendar") { setFloatingCalendarOpen(true); }
      else if (action === "calculator") { setCalculatorOpen(true); }
      // Clean up URL so the action doesn't re-fire on refresh
      const url = new URL(window.location.href);
      url.searchParams.delete("action");
      window.history.replaceState({}, "", url.toString());
    }, 200);
    return () => clearTimeout(t);
  }, []);

  // PWA install prompt
  useEffect(() => {
    const handleBeforeInstall = (e) => { e.preventDefault(); setDeferredPrompt(e); };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
  }, []);

  // Local alarm checker
  useEffect(() => {
    notificationService.startAlarmChecker(() => notes);
    return () => notificationService.stopAlarmChecker();
  }, [notes]);
  useEffect(() => { notificationService.requestPermission(); }, []);

  // Push the Focus Mode config (manual toggle + Focus-Now timer +
  // per-day schedule) into the notification service every time any of
  // them changes so the next alarm honours the latest state without
  // waiting for a service tick.
  useEffect(() => {
    notificationService.setFocusConfig({
      manual: !!settings?.focus_mode,
      until: (typeof settings?.focus_until === "number" && Number.isFinite(settings?.focus_until)) ? settings.focus_until : null,
      schedule: settings?.focus_schedule || null,
    });
  }, [settings?.focus_mode, settings?.focus_until, settings?.focus_schedule]);

  // Force a re-render every 30s so home-page brightness (which depends
  // on `notificationService.isFocusActive()`) can flip when a scheduled
  // window opens/closes or the Focus-Now timer elapses.
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    const iv = setInterval(() => setFocusTick((t) => t + 1), 30 * 1000);
    return () => clearInterval(iv);
  }, []);

  // Effective brightness for the home page. Night Visuals overrides the
  // saved home-page sliders whenever Focus Mode is active — the user's
  // per-note brightness is preserved (this only fills in for surfaces
  // that already fell back to the global default).
  //
  // We compute the active state LOCALLY from settings (mirrors the
  // notification-service logic) instead of calling
  // `notificationService.isFocusActive()` because `useMemo` runs during
  // render while `setFocusConfig` fires in a post-commit `useEffect` —
  // reading the service here would use a stale config on the first
  // render after a settings change and the chip / dim would lag one
  // render behind.
  const focusActiveNow = useMemo(() => {
    if (settings?.focus_mode) return true;
    if (typeof settings?.focus_until === "number"
        && Number.isFinite(settings.focus_until)
        && Date.now() < settings.focus_until) return true;
    return isInFocusWindow(new Date(), settings?.focus_schedule);
  }, [
    settings?.focus_mode, settings?.focus_until, settings?.focus_schedule, focusTick,
  ]);
  const effectiveBrightness = useMemo(() => {
    const nv = settings?.focus_night_visuals;
    if (focusActiveNow && nv && nv.enabled && nv.ui_brightness) return nv.ui_brightness;
    return settings?.ui_brightness;
  }, [focusActiveNow, settings?.focus_night_visuals, settings?.ui_brightness]);

  // Handle alarm actions coming back from the Service Worker (either
  // via `postMessage` when the app was already open, or via URL params
  // when a cold-launch was needed). Powers the "Snooze 5m" and
  // "Turn off" buttons on the OS notification banner.
  useEffect(() => {
    const handleAlarmAction = (action, noteId) => {
      if (!noteId) return;
      if (action === "dismiss") {
        notificationService.dismissAlarm(noteId);
      } else if (action === "snooze-5") {
        notificationService.snoozeAlarm(noteId, 5);
      } else if (action === "snooze-60") {
        notificationService.snoozeAlarm(noteId, 60);
      }
    };
    // 1) SW → open tab, via postMessage
    const onMsg = (e) => {
      if (e?.data?.type === "ALARM_ACTION") {
        handleAlarmAction(e.data.action, e.data.noteId);
      }
    };
    if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener("message", onMsg);
    }
    // 2) Cold-launch URL params (?alarm-action=…&alarm-note=…)
    try {
      const url = new URL(window.location.href);
      const action = url.searchParams.get("alarm-action");
      const noteId = url.searchParams.get("alarm-note");
      if (action && noteId) {
        handleAlarmAction(action, noteId);
        url.searchParams.delete("alarm-action");
        url.searchParams.delete("alarm-note");
        window.history.replaceState({}, "", url.toString());
      }
    } catch { /* ignore */ }
    return () => {
      if (typeof navigator !== "undefined" && navigator.serviceWorker) {
        navigator.serviceWorker.removeEventListener("message", onMsg);
      }
    };
  }, []);

  // Auto-backup — silently exports a weekly JSON when opted-in.
  // Delayed ~5s so it never competes with cold-boot rendering.
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const { maybeRunAutoBackup } = await import("./storage/autoBackup");
        const result = await maybeRunAutoBackup();
        if (result.ran) {
          toast.success("Weekly backup saved to Downloads", { duration: 6000 });
        }
      } catch (e) {
        // Silent — auto-backup should never surface an error toast
      }
    }, 5000);
    return () => clearTimeout(t);
  }, []);

  // ---------- Handlers ----------

  const handleInstallPWA = async () => {
    if (!deferredPrompt) {
      toast.info("App is already installed or install not available on this browser");
      return;
    }
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') toast.success("App installed!");
    setDeferredPrompt(null);
  };

  const handleClearAllData = async () => {
    // Optional biometric gate before showing the confirmation dialogs
    const toggles = await SecurityService.getToggles();
    const method = await SecurityService.getMethod();
    if (toggles.requireAuthClearAll && method === "biometric") {
      const ok = await SecurityService.verifyBiometric();
      if (!ok) { toast.error("Authentication failed"); return; }
    }
    // For PIN method, lock screen already gates all app entry, so no extra prompt needed
    // Two-step confirmation — actual wipe happens in performClearAllData()
    setClearStep(1);
  };

  const performClearAllData = async () => {
    try {
      await StorageService.clearAllData();
      toast.success("All data cleared");
      setClearStep(0);
      setSettingsModalOpen(false);
      haptic("error");
      fetchData();
    } catch (err) {
      console.error("Clear error:", err);
      toast.error(CLEAR_ALL_DATA_FAILURE_MESSAGE, { duration: 7000 });
      setClearStep(0);
    }
  };

  const handleRestoreFromServer = async () => {
    try {
      toast.info("Checking server for your notes...");
      const result = await StorageService.migrateFromBackend(BACKEND_URL, true);
      if (result.migrated && (result.notes > 0 || result.templates > 0)) {
        toast.success(`Restored ${result.notes} notes and ${result.templates} templates from server`, { duration: 5000 });
        fetchData();
      } else {
        toast.info("No additional notes to restore");
      }
    } catch (err) {
      console.error("Restore error:", err);
      toast.error("Failed to restore from server");
    }
  };

  const handleSaveNote = async (noteData, noteId) => {
    try {
      const now = new Date().toISOString();

      // Extract the pin-intent metadata added by NoteModal so it doesn't
      // leak into the persisted note doc. Applied to settings.pinned_subcategory_paths
      // below (Green rail) when the note lives at a nested path.
      const pinIntent = noteData._pin_intent;
      const hierarchyIntent = noteData._hierarchy_destination_intent;
      const cleanedNoteData = { ...noteData };
      delete cleanedNoteData._pin_intent;
      delete cleanedNoteData._hierarchy_destination_intent;
      noteData = cleanedNoteData;

      // ---- Natural-language reminder detection ----
      // Only runs on BRAND-NEW notes (no noteId) that don't already
      // have an alarm configured, and never when the user has
      // deliberately toggled the alarm OFF (`enabled === false`). This
      // is what prevents the "toggle off → save → alarm comes back on
      // because chrono re-parsed the title" bug: on edits we now
      // respect the user's explicit choices verbatim. Users can also
      // disable auto-detection globally via Settings → Reminders.
      const enriched = { ...noteData };
      const isEdit = !!noteId;
      const userTurnedOff = noteData.alarm && noteData.alarm.enabled === false;
      const alreadyHasAlarm = !!noteData.alarm?.datetime;
      let autoDetectDisabled = false;
      try { autoDetectDisabled = localStorage.getItem("ir_auto_detect_reminders") === "0"; }
      catch { /* localStorage blocked → assume enabled (opt-in default) */ }
      const shouldAutoDetect = !isEdit && !userTurnedOff && !alreadyHasAlarm && !autoDetectDisabled;
      if (shouldAutoDetect && noteData.title) {
        const results = chrono.parse(noteData.title, new Date(), { forwardDate: true });
        const first = results[0];
        if (first?.start) {
          const dt = first.start.date();
          if (dt.getTime() > Date.now()) {
            enriched.alarm = {
              enabled: true,
              datetime: dt.toISOString(),
              sound: noteData.alarm?.sound || "bell",
              haptic: noteData.alarm?.haptic || false,
              auto_detected: true,
            };
          }
        }
      }

      if (noteId) {
        const existing = await StorageService.getNote(noteId);
        const updated = { ...existing, ...enriched, updated_at: now };
        if (hierarchyIntent?.targetNodeId) {
          await StorageService.saveNoteWithHierarchyAssociation({
            note: updated,
            targetNodeId: hierarchyIntent.targetNodeId,
            targetNodeType: hierarchyIntent.targetNodeType,
            expectedTargetPath: hierarchyIntent.expectedTargetPath,
            expectedNoteUpdatedAt: existing?.updated_at ?? null,
            updateExistingNote: true,
          });
        } else {
          await StorageService.saveNote(updated);
        }
        toast.success("Updated!");
      } else {
        const maxOrder = notes.reduce((max, n) => Math.max(max, n.order || 0), 0);
        const newNote = {
          id: uuidv4(),
          ...enriched,
          order: maxOrder + 1,
          created_at: now,
          updated_at: now,
          last_viewed: now,
        };
        if (hierarchyIntent?.targetNodeId) {
          await StorageService.saveNewNoteWithHierarchyAssociation({
            note: newNote,
            targetNodeId: hierarchyIntent.targetNodeId,
            targetNodeType: hierarchyIntent.targetNodeType,
            expectedTargetPath: hierarchyIntent.expectedTargetPath,
          });
        } else {
          await StorageService.saveNote(newNote);
        }
        
        // HIERARCHY ACCORDION REDESIGN: Trigger animated border highlight for newly created note
        setHighlightNoteId(newNote.id);
        if (Array.isArray(newNote.category_path) && newNote.category_path.length > 0) {
          setHighlightCategoryPath(newNote.category_path);
          // Open ALL ancestors to reveal the new note
          const path = newNote.category_path;
          setHierarchyOpenPaths(prev => {
            const next = new Set(prev);
            // Add main category
            next.add(path[0]);
            // Add each subcategory path progressively
            for (let i = 1; i <= path.length; i++) {
              const ancestorKey = path.slice(0, i).join('|');
              next.add(ancestorKey);
            }
            return next;
          });
        } else if (newNote.category) {
          setHighlightCategoryPath([newNote.category]);
          setHierarchyOpenPaths(prev => new Set([...prev, newNote.category]));
        }
        
        if (enriched.alarm?.auto_detected) {
          toast.success(`Created — reminder set for ${new Date(enriched.alarm.datetime).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`, { duration: 5000 });
        } else {
          toast.success("Created!");
        }
      }
      // Apply pin-intent (from NoteModal) to settings.pinned_subcategory_paths.
      // Only relevant for nested paths (length >= 2). Flat paths use the
      // note.pinned field (already persisted above → Blue rail).
      if (pinIntent && Array.isArray(pinIntent.path) && pinIntent.path.length >= 2) {
        const path = pinIntent.path.map((s) => String(s || "").trim()).filter(Boolean);
        const key = categoryPathKey(path);
        // Read the freshest settings from storage — the React `settings`
        // closure captured at render time can be stale mid-save (esp.
        // right after another Green-rail pin), causing the new path to
        // be dropped or duplicated. IndexedDB is the source of truth.
        const currentSettings = (await StorageService.getSettings()) || {};
        const list = Array.isArray(currentSettings.pinned_subcategory_paths) ? currentSettings.pinned_subcategory_paths : [];
        const already = list.some((p) => categoryPathKey(p) === key);
        let next = list;
        if (pinIntent.wants && !already) next = [...list, path];
        else if (!pinIntent.wants && already) next = list.filter((p) => categoryPathKey(p) !== key);
        if (next !== list) {
          await StorageService.saveSettings({ pinned_subcategory_paths: next });
          // Auto-expand the Green rail so the freshly pinned sub is
          // immediately visible to the user.
          if (pinIntent.wants && !already) setPinnedSubsSectionOpen(true);
        }
      }
      fetchData();
    } catch (err) {
      console.error("Error:", err);
      toast.error("Failed to save");
    }
  };

  // Hierarchy Jump: user long-pressed the blue tree icon in a category
  // or subcategory row. Filter Home to only notes whose category_path
  // starts with `path`. Clearing the filter is a tap on the pill or a
  // second long-press. We also scroll to the top so the pill is visible.
  const handleJumpToPath = (path) => {
    const clean = (Array.isArray(path) ? path : [])
      .map((s) => String(s || "").trim())
      .filter(Boolean);
    if (clean.length === 0) return;
    setActivePathFilter(clean);
    setPendingHierarchyScrollPath(clean);
    const openKeys = getPinnedHierarchyOpenKeys(clean);
    setHierarchyOpenPaths((prev) => new Set([...prev, ...openKeys]));
    haptic("milestone");
    toast.success(`Filtered to ${clean.join(" › ")}`, {
      action: {
        label: "Clear",
        onClick: () => setActivePathFilter(null),
      },
      duration: 4500,
    });
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch { /* noop */ }
  };

  // Force refresh — nuclear PWA cache-bust for users stuck on an old
  // bundle. Unregisters every service worker, deletes every cache
  // entry, then hard-reloads. Safe: user notes live in IndexedDB and
  // are NOT touched. This is the recovery path when a bug fix ships
  // but the user's Add-to-Home-Screen PWA won't pick it up.
  const handleForceRefresh = async () => {
    try {
      toast.info("Clearing app cache and reloading…");
      // Best-effort teardown; each step is independently guarded so
      // one failure (e.g. serviceWorker unsupported) can't block the
      // reload.
      try {
        if ("serviceWorker" in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister().catch(() => null)));
        }
      } catch { /* noop */ }
      try {
        if (typeof caches !== "undefined") {
          const names = await caches.keys();
          await Promise.all(names.map((n) => caches.delete(n).catch(() => null)));
        }
      } catch { /* noop */ }
      try { sessionStorage.removeItem("sw-reloaded"); } catch { /* noop */ }
      // Give the toast a beat to render before the reload wipes it.
      setTimeout(() => {
        try { window.location.reload(); } catch { /* noop */ }
      }, 400);
    } catch (err) {
      console.error("handleForceRefresh:", err);
      toast.error("Could not force refresh — try closing and reopening the app manually.");
    }
  };

  // Deep-Hierarchy Health Check — one-tap safety net for legacy notes
  // that carry a populated `category_path` but empty (or drifted)
  // `category` / `subcategory` legacy fields. The v142 fix guarantees
  // this never happens on NEW writes, but any note that predates that
  // fix could still have stale legacy fields. Rewriting them here is
  // idempotent: only notes whose legacy fields do NOT match
  // category_path[0] / category_path[1] are touched.
  const handleFixOrphanedNotes = async () => {
    try {
      const all = await StorageService.getAllNotes();
      let fixed = 0;
      for (const n of all) {
        if (n.archived_at || n.deleted_at) continue;
        const path = Array.isArray(n.category_path)
          ? n.category_path.map((s) => String(s || "").trim()).filter(Boolean)
          : [];
        if (path.length === 0) continue;
        const wantCat = path[0] || "";
        const wantSub = path[1] || "";
        const haveCat = String(n.category || "").trim();
        const haveSub = String(n.subcategory || "").trim();
        if (haveCat === wantCat && haveSub === wantSub) continue;
        await StorageService.saveNote({
          ...n,
          category: wantCat,
          subcategory: wantSub,
          category_path: path,
          updated_at: new Date().toISOString(),
        });
        fixed += 1;
      }
      if (fixed === 0) {
        toast.success("All notes are healthy — no orphaned hierarchies found.");
      } else {
        toast.success(`Repaired ${fixed} note${fixed === 1 ? "" : "s"} — legacy fields now match category_path.`);
        fetchData();
      }
    } catch (err) {
      console.error("handleFixOrphanedNotes:", err);
      toast.error("Could not run the health check");
    }
  };

  // Quick Add: user picked an icon in the library → create a preset note.
  const handleQuickAdd = async (icon) => {
    try {
      const preset = presetForIcon(icon.name, icon.label);
      const now = new Date().toISOString();
      const maxOrder = notes.reduce((max, n) => Math.max(max, n.order || 0), 0);
      const newNote = {
        id: uuidv4(),
        ...preset,
        order: maxOrder + 1,
        created_at: now,
        updated_at: now,
        last_viewed: now,
      };
      await StorageService.saveNote(newNote);
      haptic("success");
      toast.success(`Added "${preset.title}"`);
      fetchData();
    } catch (err) {
      console.error("Quick add error:", err);
      toast.error("Could not create note");
    }
  };

  // Tile Pack: bulk-create every note in the pack.
  const handleApplyPack = async (pack) => {
    try {
      const now = new Date().toISOString();
      let maxOrder = notes.reduce((max, n) => Math.max(max, n.order || 0), 0);
      // Attach pack-of-origin metadata so section headers can render the
      // exact same accent color you see on the pack card in TilePacksModal.
      // This is data-only — no visible ribbon is added to the tile itself.
      const packMeta = {
        pack_id: pack.id,
        pack_name: pack.name,
        pack_accent: pack.accent,
      };
      for (const n of pack.notes) {
        maxOrder += 1;
        await StorageService.saveNote({
          id: uuidv4(),
          ...n,
          ...packMeta,
          order: maxOrder,
          created_at: now,
          updated_at: now,
          last_viewed: now,
        });
      }
      haptic("milestone");
      toast.success(`Applied "${pack.name}" — ${pack.notes.length} tiles added`, { duration: 5000 });
      setTilePacksOpen(false);
      fetchData();
    } catch (err) {
      console.error("Apply pack error:", err);
      toast.error("Could not apply pack");
    }
  };

  // Sync existing pack-applied notes back to their original pack's accent —
  // used by the Settings "Sync pack colors" button. Best-effort match by note
  // title against TILE_PACKS + any custom packs the user has built.
  const handleSyncPackColors = async () => {
    try {
      const s = await StorageService.getSettings();
      const customPacks = Array.isArray(s?.custom_packs) ? s.custom_packs : [];
      const allPacks = [...TILE_PACKS, ...customPacks];
      let updated = 0;
      for (const n of notes) {
        if (n.pack_accent || n.archived_at || n.deleted_at) continue;
        // Prefer an exact title + icon match (higher confidence),
        // fall back to title only.
        const match = allPacks.find(p => p.notes.some(pn =>
          pn.title === n.title && (pn.icon || null) === (n.icon || null)
        )) || allPacks.find(p => p.notes.some(pn => pn.title === n.title));
        if (!match) continue;
        await StorageService.saveNote({
          ...n,
          pack_id: match.id,
          pack_name: match.name,
          pack_accent: match.accent,
        });
        updated += 1;
      }
      if (updated === 0) {
        toast.info("No matches found — nothing to sync.");
      } else {
        toast.success(`Synced ${updated} tile${updated === 1 ? "" : "s"} back to their pack colors`);
      }
      fetchData();
    } catch (err) {
      console.error("Sync pack colors error:", err);
      toast.error("Could not sync pack colors");
    }
  };


  const handleTourDismiss = async () => {
    setTourOpen(false);
    try {
      const updated = await StorageService.saveSettings({ tour_completed: true });
      setSettings(updated);
    } catch { /* non-fatal */ }
  };

  // Delete flow — open a two-choice dialog (Archive vs Trash) and defer the
  // actual action. `recentAction` drives the persistent floating pill.
  const [deleteChoice, setDeleteChoice] = useState(null); // { ids: string[] } | null
  const [pendingCategoryDelete, setPendingCategoryDelete] = useState(null); // { path[] }
  // Pre-step warning shown BEFORE deleteChoice when the user taps the
  // trash icon on a category or subcategory header. Offers "Move to
  // Uncategorized" as an escape hatch that saves the underlying notes.
  const [categoryDeleteWarning, setCategoryDeleteWarning] = useState(null);
  // { path: string[], ids: string[], label: string, kind: 'category'|'subcategory' }

  // Clear pendingCategoryDelete if the user cancels the delete-choice dialog.
  useEffect(() => {
    if (deleteChoice === null && pendingCategoryDelete !== null) {
      setPendingCategoryDelete(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleteChoice]);
  const [recentAction, setRecentAction] = useState(null); // { type, count, undoSnap } | null
  const [archiveTrashOpen, setArchiveTrashOpen] = useState(false);
  const [hierarchyTrashOpen, setHierarchyTrashOpen] = useState(false);
  const [hierarchyGlitchContext, setHierarchyGlitchContext] = useState(null);
  const [quickAccessOpen, setQuickAccessOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);

  const handleDeleteNote = (noteId) => {
    setDeleteChoice({ ids: [noteId] });
  };

  // Revalidate category membership when the user chooses Archive or Trash.
  // A note may be added or moved while the chooser is open, after the warning's
  // earlier confirmation. If membership changed, require fresh confirmation.
  const refreshPendingCategoryMembership = async (ids) => {
    const path = pendingCategoryDelete?.path;
    if (!path) return true;

    let latestIds;
    try {
      latestIds = await getCurrentNoteIdsUnderCategoryPath(StorageService, path);
    } catch (err) {
      console.error("Could not refresh notes before category lifecycle action:", err);
      setPendingCategoryDelete(null);
      setCategoryDeleteWarning({
        path,
        ids: Array.isArray(ids) ? ids : [],
        label: path[path.length - 1],
        kind: path.length === 1 ? "category" : "subcategory",
      });
      toast.error("Could not verify the category's notes. Please review the warning and try again.");
      return false;
    }

    if (!hasSameNoteIdMembership(ids, latestIds)) {
      setPendingCategoryDelete(null);
      setCategoryDeleteWarning({
        path,
        ids: latestIds,
        label: path[path.length - 1],
        kind: path.length === 1 ? "category" : "subcategory",
      });
      toast.info("The notes in this category changed. Review the updated count and confirm again.");
      return false;
    }
    return true;
  };

  const performArchive = async (ids) => {
    if (!(await refreshPendingCategoryMembership(ids))) return;
    const pendingPath = pendingCategoryDelete?.path;
    let lifecycleResult;
    try {
      lifecycleResult = await applyStoredNoteLifecycle({
        storage: StorageService,
        ids,
        path: pendingPath,
        transitionAction: pendingPath ? "archive" : undefined,
        transitionNote: (id) => StorageService.archiveNote(id),
        cleanupPinnedRefs: pendingPath
          ? () => cleanupPinnedRefsForPath(pendingPath)
          : undefined,
      });
    } catch (err) {
      const recovery = recoverCategoryLifecycleFailure({
        error: err,
        path: pendingPath,
        ids,
        setPendingCategoryDelete,
        setCategoryDeleteWarning,
        toast,
        fetchData,
      });
      if (recovery === "membership-changed") return;
      throw err;
    }
    const { undoSnap, pinSnap } = lifecycleResult;
    haptic("long");
    if (pendingPath) setPendingCategoryDelete(null);
    fetchData();
    setRecentAction({ type: "archive", count: undoSnap.size, undoSnap, pinSnap });
  };

  const performTrash = async (ids) => {
    if (!(await refreshPendingCategoryMembership(ids))) return;
    const pendingPath = pendingCategoryDelete?.path;
    let lifecycleResult;
    try {
      lifecycleResult = await applyStoredNoteLifecycle({
        storage: StorageService,
        ids,
        path: pendingPath,
        transitionAction: pendingPath ? "trash" : undefined,
        transitionNote: (id) => StorageService.moveNoteToTrash(id),
        cleanupPinnedRefs: pendingPath
          ? () => cleanupPinnedRefsForPath(pendingPath)
          : undefined,
      });
    } catch (err) {
      const recovery = recoverCategoryLifecycleFailure({
        error: err,
        path: pendingPath,
        ids,
        setPendingCategoryDelete,
        setCategoryDeleteWarning,
        toast,
        fetchData,
      });
      if (recovery === "membership-changed") return;
      throw err;
    }
    const { undoSnap, pinSnap } = lifecycleResult;
    haptic("long");
    if (pendingPath) setPendingCategoryDelete(null);
    fetchData();
    setRecentAction({ type: "trash", count: undoSnap.size, undoSnap, pinSnap });
  };

  const undoRecentAction = async () => {
    if (!recentAction?.undoSnap) return;
    // Restore every note first. The shared helpers reject incomplete atomic
    // restores so Undo and pinned shortcuts remain available for a safe retry.
    try {
      if (recentAction.type === "uncategorize") {
        await restoreStoredNoteCategories({
          storage: StorageService,
          undoSnap: recentAction.undoSnap,
        });
      } else {
        await restoreStoredNoteLifecycles({
          storage: StorageService,
          undoSnap: recentAction.undoSnap,
        });
      }
    } catch (err) {
      // Keep Undo available if note restoration fails partway through.
      // Reapplying the captured category/lifecycle state is safe on retry.
      console.error("Undo note restoration error:", err);
      toast.error("Could not complete Undo. The Undo action is still available; please retry.");
      fetchData();
      return;
    }
    // Restore only the pin references captured by the destructive action.
    // The helper preserves pins created after deletion and original positions.
    const pinSnap = recentAction.pinSnap;
    if (pinSnap) {
      try {
        const updated = await StorageService.updateSettingsAtomically((current) => ({
          ...current,
          ...restorePinnedRefs(current, pinSnap),
        }));
        setSettings(updated);
      } catch (err) {
        // Keep the Undo action available so a temporary settings-storage
        // failure can be retried. Note restoration is safe to repeat, and
        // restorePinnedRefs avoids duplicating references already restored.
        console.error("Undo pinSnap restore error:", err);
        toast.error("Notes restored, but pinned shortcuts could not be restored. Please retry Undo.");
        return;
      }
    }
    setRecentAction(null);
    fetchData();
    toast.success("Restored");
  };

  // Category-warning handlers ------------------------------------------------
  // "Move to Uncategorized" — strip category / subcategory / category_path
  // on every affected note so they resurface at the top-level ungrouped
  // list. Also clears any pinned refs that used to point at the vanishing
  // category so no ghost pin lingers.
  //
  // Repair #2A · B — capture BOTH the previous note hierarchy state AND
  // the `pinSnap` returned by cleanup so Undo can reverse both halves
  // through the existing `recentAction` architecture. Returns
  // `{ undoSnap, pinSnap }` for the caller to store on `recentAction`.
  const moveIdsToUncategorized = async (ids, path) =>
    moveStoredNotesToUncategorized({
      storage: StorageService,
      ids,
      path,
      cleanupPinnedRefs: cleanupPinnedRefsForPath,
    });

  const handleCategoryWarningMove = async () => {
    const cur = categoryDeleteWarning;
    if (!cur) return;

    // Refresh membership at action time so notes added or moved into this
    // category while the warning was open are included. Fail closed if the
    // current note list cannot be verified.
    let latestIds;
    try {
      latestIds = await getCurrentNoteIdsUnderCategoryPath(StorageService, cur.path);
    } catch (err) {
      console.error("Could not refresh notes before moving category to Uncategorized:", err);
      toast.error("Could not verify the category's notes. Please try again.");
      return;
    }

    // If membership changed while the warning was open, refresh the count
    // and require a fresh confirmation before changing any notes.
    if (!hasSameNoteIdMembership(cur.ids, latestIds)) {
      setCategoryDeleteWarning({ ...cur, ids: latestIds });
      toast.info("The notes in this category changed. Review the updated count and confirm again.");
      return;
    }

    try {
      const { undoSnap, pinSnap } = await moveIdsToUncategorized(latestIds, cur.path);
      // Close only after storage and pinned-reference cleanup both succeed.
      setCategoryDeleteWarning(null);
      haptic("tap");
      // Auto-expand the Uncategorized bucket so the user immediately
      // sees the moved notes land there.
      setUncategorizedOpen(true);
      try { localStorage.setItem("ir_uncategorized_open", "1"); } catch { /* ignore */ }
      const movedCount = undoSnap.size;
      toast.success(`Moved ${movedCount} note${movedCount === 1 ? "" : "s"} to Uncategorized`);
      fetchData();
      // Wire Undo (Repair #2A · B) — restores note hierarchy AND any
      // pinned refs that cleanup removed.
      setRecentAction({
        type: "uncategorize",
        count: movedCount,
        undoSnap,
        pinSnap,
      });
    } catch (err) {
      console.error("Move to Uncategorized failed:", err);
      if (err?.code === "CATEGORY_MEMBERSHIP_CHANGED" && Array.isArray(err.currentNoteIds)) {
        // The transaction rechecked membership immediately before writing.
        // No notes were changed; refresh the warning and require confirmation.
        setCategoryDeleteWarning({ ...cur, ids: err.currentNoteIds });
        toast.info("The notes in this category changed. Review the updated count and confirm again.");
        fetchData();
        return;
      }
      // Reopen the warning so the user can retry after a recoverable
      // storage failure. The storage helper attempts rollback before
      // rejecting; if rollback was incomplete, make that explicit.
      setCategoryDeleteWarning(cur);
      toast.error(
        err?.rollbackErrors?.length
          ? "Moving notes failed and some notes could not be restored automatically. Please review them before retrying."
          : "Could not move notes to Uncategorized. The warning has been reopened so you can retry."
      );
      fetchData();
    }
  };

  const handleCategoryWarningContinue = async () => {
    await continueCategoryWarning({
      storage: StorageService,
      warning: categoryDeleteWarning,
      setWarning: setCategoryDeleteWarning,
      setPendingCategoryDelete,
      setDeleteChoice,
      toast,
      onError: (err) => console.error("Could not refresh notes before category deletion:", err),
    });
  };

  const handleTogglePin = async (noteId) => {
    try {
      const existing = await StorageService.getNote(noteId);
      if (!existing) return;
      // Smart pin — same semantics as the pin toggle inside NoteModal:
      //   flat note (path < 2)   → toggles note.pinned (Blue rail)
      //   nested note (path >= 2) → toggles subcategory pin (Green rail),
      //                              adds/removes the full category_path
      //                              in settings.pinned_subcategory_paths
      const path = Array.isArray(existing.category_path) && existing.category_path.length > 0
        ? existing.category_path
        : [existing.category, existing.subcategory].filter(Boolean);
      const cleanPath = path.map((s) => String(s || "").trim()).filter(Boolean);
      if (cleanPath.length >= 2) {
        const key = categoryPathKey(cleanPath);
        const current = (await StorageService.getSettings()) || {};
        const list = Array.isArray(current.pinned_subcategory_paths) ? current.pinned_subcategory_paths : [];
        const alreadySubPinned = list.some((p) => categoryPathKey(p) === key);
        // If either the note itself is (legacy) pinned OR the sub is
        // pinned, this tap is an "unpin" — otherwise it's a "pin".
        const isCurrentlyPinned = !!existing.pinned || alreadySubPinned;
        const nextList = alreadySubPinned
          ? list.filter((p) => categoryPathKey(p) !== key)
          : (isCurrentlyPinned ? list : [...list, cleanPath]);
        await StorageService.saveSettings({ pinned_subcategory_paths: nextList });
        // Always sync the note's own pin flag off — the Green rail is
        // the source of truth for nested paths.
        if (existing.pinned) {
          await StorageService.saveNote({ ...existing, pinned: false, updated_at: new Date().toISOString() });
        }
        // Auto-expand the Green pinned-subcategories accordion so the
        // user sees the freshly pinned subcategory land at the top.
        if (!isCurrentlyPinned) setPinnedSubsSectionOpen(true);
        haptic("tap");
        toast.success(isCurrentlyPinned ? "Unpinned subcategory" : "Pinned subcategory to top");
        fetchData();
        return;
      }
      const updated = { ...existing, pinned: !existing.pinned, updated_at: new Date().toISOString() };
      await StorageService.saveNote(updated);
      haptic("tap");
      fetchData();
    } catch (err) {
      toast.error("Failed");
    }
  };

  // 🔒 LOCKED (star-mode expanded text) — see /app/memory/LOCKED_SURFACES.md
  // Password required to modify: 2020
  // Silent auto-save from the full-screen editor
  const handleSaveInline = async (noteId, patch) => {
    try {
      const existing = await StorageService.getNote(noteId);
      if (!existing) return;
      const updated = { ...existing, ...patch, updated_at: new Date().toISOString() };
      await StorageService.saveNote(updated);
      const [notesData, catsData] = await Promise.all([
        StorageService.getAllNotes(),
        StorageService.getCategories(),
      ]);
      setNotes(notesData);
      setCategories(catsData);
    } catch (err) {
      console.error("Inline save error:", err);
      toast.error("Failed to save");
    }
  };

  const handleSaveSettings = async (settingsData) => {
    try {
      const updated = await StorageService.saveSettings(settingsData);
      setSettings(updated);
    } catch (err) {
      toast.error("Failed");
    }
  };

  const handleChangeViewMode = async (mode) => {
    setViewMode(mode);
    try {
      const updated = await StorageService.saveSettings({ view_mode: mode });
      setSettings(updated);
    } catch (err) {
      // non-fatal — just doesn't persist
    }
  };

  const handleGridColumnsChange = async (nextGridColumns) => {
    // Optimistic UI — persist to IndexedDB in the background.
    setSettings((prev) => ({ ...prev, grid_columns: nextGridColumns }));
    try {
      const updated = await StorageService.saveSettings({ grid_columns: nextGridColumns });
      setSettings(updated);
    } catch {
      /* non-fatal */
    }
  };

  // Effective column count for the currently-active viewport class.
  // Falls back to the fluid `.notes-grid` behaviour when the user has
  // never customised (initial gridColumns is undefined).
  const effectiveGridColumns = useEffectiveGridColumns(settings?.grid_columns);
  // One-shot persistence clamp: if a legacy stored value asked for 4
  // (or more) tiles per row on mobile portrait, rewrite it to 3 so the
  // Tiles menu reflects the new cap and the setting is stable across
  // reloads. Runs only when the stored value actually exceeds 3.
  useEffect(() => {
    const gc = settings?.grid_columns;
    if (gc && typeof gc.mobile_portrait === "number" && gc.mobile_portrait > 3) {
      const clamped = { ...gc, mobile_portrait: 3 };
      StorageService.saveSettings({ grid_columns: clamped }).then((updated) => {
        if (updated) setSettings(updated);
      }).catch(() => { /* non-fatal */ });
    }
  }, [settings?.grid_columns?.mobile_portrait]);
  // Inline-style spread applied to every `.notes-grid` render — only
  // sets grid-template-columns when the user has actively customised;
  // otherwise stays empty so the fluid auto-fill CSS keeps working.
  const gridStyle = effectiveGridColumns
    ? { gridTemplateColumns: `repeat(${effectiveGridColumns}, minmax(0, 1fr))` }
    : undefined;
  const handleToggleTheme = async () => {
    const next = !isDark;
    setIsDark(next);
    haptic("tap");
    try {
      const updated = await StorageService.saveSettings({ theme_preference: next ? 'dark' : 'light' });
      setSettings(updated);
    } catch { /* non-fatal */ }
  };

  const handleDragStart = () => {
    haptic("tap");
    // Lock horizontal touch gestures for the duration of the drag so
    // dragging a category / subcategory sideways can never pan the
    // underlying page. `.ir-dragging` on <html> is picked up by the
    // global CSS rule that forces `touch-action: pan-y` + hides any
    // stray X overflow while a drag is in flight.
    try { document.documentElement.classList.add("ir-dragging"); } catch { /* noop */ }
  };
  const handleDragCleanup = () => {
    try { document.documentElement.classList.remove("ir-dragging"); } catch { /* noop */ }
    // Belt-and-suspenders: if a rogue gesture ever slipped past the
    // CSS locks and left the page shifted horizontally (older PWA
    // shells reported this on some Android WebViews), snap it back
    // to x=0 on every drop so the next drag release recovers the
    // view without needing a reload.
    try {
      window.scrollTo({ left: 0, top: window.scrollY });
      document.documentElement.scrollLeft = 0;
      document.body.scrollLeft = 0;
    } catch { /* noop */ }
  };

  // Modifier-key state during drag. Hold ⌘ / Ctrl while dropping across
  // packs to switch the default COPY behaviour into a MOVE. The ref is
  // updated by a window-level key listener (below) so drag-end can read
  // the live value without state-timing races.
  const modifierHeldRef = useRef(false);
  useEffect(() => {
    const onKey = (e) => {
      modifierHeldRef.current = !!(e.metaKey || e.ctrlKey);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, []);

  // Pointer-type state at drag initiation. On touch devices there is no
  // keyboard modifier available, so a finger drag across categories would
  // otherwise fall through to the default COPY branch and duplicate the
  // tile. Track whether the most recent gesture was a touch (finger /
  // stylus) and treat those cross-category drops as MOVE by default —
  // matching what a mobile user expects from a drag-to-reorganise gesture.
  // Desktop mouse drops still default to COPY unless ⌘ / Ctrl is held.
  const touchDragRef = useRef(false);
  useEffect(() => {
    const onPointerDown = (e) => {
      const t = e.pointerType;
      touchDragRef.current = t === "touch" || t === "pen";
    };
    const onTouchStart = () => {
      touchDragRef.current = true;
    };
    const onMouseDown = () => {
      touchDragRef.current = false;
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
    window.addEventListener("mousedown", onMouseDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("touchstart", onTouchStart, true);
      window.removeEventListener("mousedown", onMouseDown, true);
    };
  }, []);

  // Multi-select + bulk actions — every selection helper, modal flag,
  // and bulk handler is owned by the hook.
  const bulk = useBulkActions({ settings, fetchData });
  const {
    selectMode, selectedIds, setSelectMode,
    isSelected, toggleSelect, clearSelection, enterSelectMode,
    moveToOpen, setMoveToOpen,
    batchStudioOpen, setBatchStudioOpen,
    pendingCopyTarget, setPendingCopyTarget,
    confirmDeleteOpen, setConfirmDeleteOpen,
    openDeleteConfirm, confirmBulkDelete,
    bulkMoveTo, bulkCopyTo,
    bulkDuplicateInPlace,
    bulkTogglePin, bulkSetColor, bulkSetAlarm, bulkClearAlarm,
    bulkExportPDF,
    bulkExportMarkdown,
  } = bulk;
  const inSelectMode = selectMode;
  // Swipe-to-select handler shared by every list-view row.
  const handleSwipeSelect = (noteId) => {
    if (!inSelectMode) enterSelectMode();
    toggleSelect(noteId);
  };

  const handleDragEnd = async (result) => {
    // Always release the horizontal-gesture lock the moment the drag
    // finishes — whether the user dropped on a valid target, cancelled,
    // or the persistence step threw. Wrapping the entire body in
    // try/finally guarantees `.ir-dragging` on <html> never gets stuck.
    try {
    if (!result.destination) return;
    const { source, destination, draggableId, type } = result;
    if (source.droppableId === destination.droppableId && source.index === destination.index) return;

    try {
      // 1) CATEGORY REORDER — standard arrayMove.
      if (type === "category") {
        const currentOrder = grouped.map(([name]) => name);
        const draggedName = currentOrder[source.index];
        const items = Array.from(currentOrder);
        const [moved] = items.splice(source.index, 1);
        items.splice(destination.index, 0, moved);

        await StorageService.saveCategoryOrder(items);
        await fetchData();
        haptic("milestone");
        toast.success(`Moved "${draggedName}"`);
        return;
      }

      // 2) NOTE MOVE
      const noteId = draggableId.replace(/^note-/, "");
      const CAT_PREFIX = "notes-in-";
      const NESTED_PREFIX = "notes-at-path::";
      const NESTED_SEP = "|";

      // 2a) NESTED-PATH DROP — dropped INSIDE a deep sub-group. Rewrite
      // the note's `category_path` (and legacy category/subcategory) to
      // match the destination sub-group's full path.
      if (destination.droppableId.startsWith(NESTED_PREFIX)) {
        const dstPath = destination.droppableId
          .slice(NESTED_PREFIX.length)
          .split(NESTED_SEP)
          .map((s) => s.replace("/", NESTED_SEP)) // reverse of encode
          .filter((s) => s && s.trim());
        // No-op if source is exactly the same path
        const srcPath = source.droppableId.startsWith(NESTED_PREFIX)
          ? source.droppableId.slice(NESTED_PREFIX.length).split(NESTED_SEP)
          : null;
        if (srcPath && categoryPathKey(srcPath) === categoryPathKey(dstPath)) return;

        const original = notes.find((n) => n.id === noteId);
        if (!original) return;
        const prevPath = Array.isArray(original.category_path) && original.category_path.length > 0
          ? original.category_path
          : [original.category, original.subcategory].filter((s) => s && String(s).trim());

        await StorageService.saveNote({
          ...original,
          category: dstPath[0] || "",
          subcategory: dstPath[1] || "",
          category_path: dstPath,
          updated_at: new Date().toISOString(),
        });
        await fetchData();
        haptic("milestone");
        toast.success(`Moved to "${dstPath.join(" › ")}"`, {
          action: {
            label: "Undo",
            onClick: async () => {
              const back = await StorageService.getNote(noteId);
              if (!back) return;
              await StorageService.saveNote({
                ...back,
                category: prevPath[0] || "",
                subcategory: prevPath[1] || "",
                category_path: prevPath,
                updated_at: new Date().toISOString(),
              });
              fetchData();
            },
          },
          duration: 6000,
        });
        return;
      }

      const srcCat = source.droppableId.startsWith(CAT_PREFIX) ? source.droppableId.slice(CAT_PREFIX.length) : null;
      const dstCat = destination.droppableId.startsWith(CAT_PREFIX) ? destination.droppableId.slice(CAT_PREFIX.length) : null;

      // Cross-category tile drag. DEFAULT on DESKTOP MOUSE = COPY
      // (original stays, new duplicate lands in the destination). Hold
      // ⌘ (Mac) or Ctrl (Windows/Linux) at drop time to switch to MOVE.
      // DEFAULT on TOUCH devices = MOVE — a finger drag between
      // categories reorganises the existing tile rather than cloning
      // it, since there is no keyboard modifier available on mobile.
      if (srcCat !== null && dstCat !== null && srcCat !== dstCat) {
        const original = notes.find(n => n.id === noteId);
        if (!original) return;
        const wantMove = modifierHeldRef.current === true || touchDragRef.current === true;

        if (wantMove) {
          const prev = await StorageService.moveNoteToCategory(noteId, dstCat, "");
          await fetchData();
          const dstLabel = dstCat || "Uncategorized";
          toast.success(`Moved to "${dstLabel}"`, {
            action: prev ? {
              label: "Undo",
              onClick: async () => {
                // Restore the ORIGINAL deep hierarchy verbatim — not
                // just the top two legacy fields — so a source path
                // like ["Work","Projects","2026","January"] round-trips.
                await StorageService.moveNoteToCategory(
                  noteId,
                  prev.category,
                  prev.subcategory,
                  { categoryPath: prev.category_path }
                );
                fetchData();
              },
            } : undefined,
            duration: 6000,
          });
          return;
        }

        const now = new Date().toISOString();
        const maxOrder = notes.reduce((m, n) => Math.max(m, n.order || 0), 0);
        const copy = {
          ...original,
          id: uuidv4(),
          // Explicit destination hierarchy — must NOT inherit the
          // source's `category_path`, since spreading `...original`
          // would otherwise leave a stale deep path attached to a
          // copy that lives at a different destination.
          category_path: dstCat ? [dstCat] : [],
          category: dstCat,
          subcategory: "",
          created_at: now,
          updated_at: now,
          order: maxOrder + 1,
        };
        await StorageService.saveNote(copy);
        await fetchData();
        const dstLabel = dstCat || "Uncategorized";
        toast.success(`Copied to "${dstLabel}" · Hold ⌘/Ctrl to move`, {
          action: {
            label: "Undo",
            onClick: async () => {
              await StorageService.deleteNote(copy.id);
              fetchData();
            },
          },
          duration: 6000,
        });
        return;
      }

      // Same-list reorder (flat grid, flat list, or within one category).
      //
      // For per-category droppables (`notes-in-<cat>`), source.index /
      // destination.index are LOCAL to that category — we must reorder
      // against the local grouped[cat] slice, THEN splice the result back
      // into the FULL global note order before persisting. Persisting only
      // the local slice would reset `note.order` values 0..N-1 for that
      // category and collide with every other category's order values,
      // causing tiles to jump to unexpected positions on the next render.
      let localList;
      if (srcCat !== null) {
        const entry = srcCat === "" ? null : grouped.find(([n]) => n === srcCat);
        localList = entry ? entry[1] : uncategorized;
      } else {
        localList = processedNotes;
      }

      const reorderedLocal = Array.from(localList);
      const [reorderedItem] = reorderedLocal.splice(source.index, 1);
      if (!reorderedItem) return; // safety
      reorderedLocal.splice(destination.index, 0, reorderedItem);

      // Build the FULL new ordering: iterate the currently-sorted global
      // list and, whenever we hit a note that belonged to the reordered
      // slice, replace it with the next item from the new local order.
      // Every other note keeps its relative position.
      let finalOrderIds;
      if (srcCat === null) {
        // Flat / ungrouped path — the visible list IS the global list.
        finalOrderIds = reorderedLocal.map(n => n.id);
      } else {
        const localIds = new Set(localList.map(n => n.id));
        const globalSorted = [...notes].sort(
          (a, b) => ((a.order ?? 0) - (b.order ?? 0)) ||
                    ((a.created_at || "") < (b.created_at || "") ? 1 : -1)
        );
        const queue = [...reorderedLocal];
        finalOrderIds = globalSorted.map(n => (localIds.has(n.id) ? queue.shift().id : n.id));
      }

      await StorageService.reorderNotes(finalOrderIds);

      // Drag-and-drop implies the "Manual Order" sort mode. If the user
      // is in a different sort mode the reorder would be invisible
      // (the view would resort by date / title etc. and the item
      // would snap back). Auto-switching preserves the user's action.
      if (sortBy !== "custom") {
        setSortBy("custom");
        StorageService.saveSettings({ sort_by: "custom" }).catch(() => {});
        toast.success("Manual Order enabled");
      }
      fetchData();
    } catch (err) {
      console.error("Reorder error:", err);
      toast.error("Could not move");
    }
    } finally {
      handleDragCleanup();
    }
  };

  // dnd-kit reorder handler — used by SortableTileGrid in grid view
  // to persist a 2D drop. Mirrors the same-list reorder branch of
  // handleDragEnd. `localList` is the source list (either a specific
  // category's notes or the ungrouped `processedNotes` if category is
  // null); `newLocalOrder` is the same list after arrayMove.
  const handleSortableReorder = async (localList, newLocalOrder) => {
    try {
      const localIds = new Set(localList.map((n) => n.id));
      const isFlat = localList === processedNotes;
      let finalOrderIds;
      if (isFlat) {
        finalOrderIds = newLocalOrder.map((n) => n.id);
      } else {
        const globalSorted = [...notes].sort(
          (a, b) => ((a.order ?? 0) - (b.order ?? 0)) ||
                    ((a.created_at || "") < (b.created_at || "") ? 1 : -1)
        );
        const queue = [...newLocalOrder];
        finalOrderIds = globalSorted.map((n) => (localIds.has(n.id) ? queue.shift().id : n.id));
      }
      await StorageService.reorderNotes(finalOrderIds);
      if (sortBy !== "custom") {
        setSortBy("custom");
        StorageService.saveSettings({ sort_by: "custom" }).catch(() => {});
        toast.success("Manual Order enabled");
      }
      fetchData();
      haptic("success");
    } catch (err) {
      console.error("Sortable reorder error:", err);
      toast.error("Could not move");
    }
  };

  // Cross-pack tile drop (dnd-kit). Mirrors the existing cross-category
  // semantics of the hello-pangea handler: default is COPY, holding
  // ⌘ / Ctrl during the drop switches to MOVE. srcPack / dstPack of
  // "" mean the Uncategorized bucket.
  const handleCrossPackMove = async (srcPack, dstPack, noteId, mode) => {
    if (srcPack === dstPack) return;
    try {
      if (mode === "move") {
        const prev = await StorageService.moveNoteToCategory(noteId, dstPack, "");
        await fetchData();
        haptic("milestone");
        toast.success(`Moved to "${dstPack || "Uncategorized"}"`, {
          action: prev ? {
            label: "Undo",
            onClick: async () => {
              // Restore full previous hierarchy including deep path.
              await StorageService.moveNoteToCategory(
                noteId,
                prev.category,
                prev.subcategory,
                { categoryPath: prev.category_path }
              );
              fetchData();
            },
          } : undefined,
          duration: 6000,
        });
        return;
      }
      const original = notes.find((n) => n.id === noteId);
      if (!original) return;
      const now = new Date().toISOString();
      const maxOrder = notes.reduce((m, n) => Math.max(m, n.order || 0), 0);
      const copy = {
        ...original,
        id: uuidv4(),
        // Cross-pack copy — destination pack IS the note's new
        // top-level category. Must NOT inherit the source's
        // `category_path` (would leave stale deep hierarchy on a
        // copy that lives in a different pack).
        category_path: dstPack ? [dstPack] : [],
        category: dstPack,
        subcategory: "",
        created_at: now,
        updated_at: now,
        order: maxOrder + 1,
      };
      await StorageService.saveNote(copy);
      await fetchData();
      haptic("milestone");
      toast.success(`Copied to "${dstPack || "Uncategorized"}" · Hold ⌘/Ctrl to move`, {
        action: {
          label: "Undo",
          onClick: async () => {
            await StorageService.deleteNote(copy.id);
            fetchData();
          },
        },
        duration: 6000,
      });
    } catch (err) {
      console.error("Cross-pack move error:", err);
      toast.error("Could not move");
    }
  };

  // Toggle a category's pinned-to-top state. Pinned categories bubble
  // above every non-pinned category in the grid. Multiple pinned
  // categories keep the order they were pinned.
  const handleTogglePinTop = async (cat) => {
    try {
      // Read fresh from IndexedDB to avoid clobbering pins made in the
      // last few ms by other flows (editor save / tile pin).
      const current = (await StorageService.getSettings()) || {};
      const list = Array.isArray(current.pinned_categories) ? current.pinned_categories : [];
      const wasPinned = list.includes(cat);
      const next = wasPinned ? list.filter((n) => n !== cat) : [...list, cat];
      await StorageService.saveSettings({ pinned_categories: next });
      haptic("milestone");
      if (!wasPinned) setPinnedCatsSectionOpen(true);
      toast.success(wasPinned ? `"${cat}" unpinned from top` : `"${cat}" pinned to top`);
      fetchData();
    } catch (err) {
      console.error("Toggle pin-top error:", err);
    }
  };

  // Toggle a subcategory's pinned state. Pinned subcategories remain
  // in their original hierarchy; the Green "Pinned N subcategories" rail
  // displays shortcuts to them. Path is stored as an array of strings;
  // comparisons use a joined key.
  const handleUnpinSavedHierarchyNode = async (nodeId) => {
    try {
      await savedHierarchyRenderData.setPinned(nodeId, false);
      toast.success("Hierarchy item unpinned.");
    } catch (error) {
      toast.error(error?.message || "Could not unpin hierarchy item.");
      await savedHierarchyRenderData.reload();
    }
  };

  const handleTogglePinSubcategory = async (path) => {
    try {
      const arr = Array.isArray(path) ? path : [];
      if (arr.length < 2) return; // must be a subcategory, not a top-level cat
      const key = categoryPathKey(arr);
      const current = (await StorageService.getSettings()) || {};
      const list = Array.isArray(current.pinned_subcategory_paths) ? current.pinned_subcategory_paths : [];
      const has = list.some((p) => categoryPathKey(p) === key);
      const next = has
        ? list.filter((p) => categoryPathKey(p) !== key)
        : [...list, arr.map((s) => String(s || "").trim())];
      await StorageService.saveSettings({ pinned_subcategory_paths: next });
      haptic("milestone");
      if (!has) setPinnedSubsSectionOpen(true);
      const label = arr[arr.length - 1];
      toast.success(has ? `"${label}" unpinned` : `"${label}" pinned to top`);
      fetchData();
    } catch (err) {
      console.error("Toggle pin-subcategory error:", err);
    }
  };

  const handleBackup = async () => {
    try {
      // Optional biometric gate before exporting (Repair #4). Matches the
      // existing pattern used by exportToPDF / handleClearAllData: only
      // biometric method triggers an explicit prompt — for PIN the app
      // launch lock already gates entry.
      const toggles = await SecurityService.getToggles();
      const method = await SecurityService.getMethod();
      if (toggles.requireAuthExport && method === "biometric") {
        const ok = await SecurityService.verifyBiometric();
        if (!ok) { toast.error("Authentication failed"); return; }
      }
      const data = await StorageService.exportAllData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const filename = `iron-rabbit-backup-${format(new Date(), "yyyy-MM-dd-HHmm")}.json`;
      saveAs(blob, filename);
      toast.success("Backup exported!");
    } catch (err) {
      console.error("Backup error:", err);
      toast.error("Backup failed");
    }
  };

  const handleRestore = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      // Optional biometric gate BEFORE any read/parse/import (Repair #4).
      // Order matters: authenticate first, then touch IndexedDB. Aborts
      // cleanly (input reset in `finally`) so the user can re-pick.
      const toggles = await SecurityService.getToggles();
      const method = await SecurityService.getMethod();
      if (toggles.requireAuthRestore && method === "biometric") {
        const ok = await SecurityService.verifyBiometric();
        if (!ok) { toast.error("Authentication failed"); return; }
      }
      const text = await file.text();
      const data = JSON.parse(text);
      const result = await StorageService.importAllData(data);
      toast.success(`Restored ${result.notes} notes, ${result.templates} templates`);
      fetchData();
    } catch (err) {
      console.error("Restore error:", err);
      toast.error("Invalid backup file");
    } finally {
      e.target.value = '';
    }
  };

  // ---------- Derived data ----------

  const processedNotes = useMemo(() => {
    let result = [...notes];
    // Lifecycle filter — hide archived and trashed from every view except
    // their dedicated "archived" / "trash" filter selections.
    if (filterBy === "archived") {
      result = result.filter(n => n.archived_at);
    } else if (filterBy === "trash") {
      result = result.filter(n => n.deleted_at);
    } else {
      result = result.filter(n => !n.archived_at && !n.deleted_at);
    }
    // Panic mode: filter to only the "safe" category (or empty view if none set)
    if (autoLock.panic) {
      const safeCat = autoLock.safeCategory || "";
      result = safeCat ? result.filter(n => (n.category || "") === safeCat) : [];
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      // Support "#tag" tokens as a direct tag filter alongside free-text search
      const tagTokens = (q.match(/#[a-z0-9_-]+/g) || []).map(t => t.slice(1));
      const rest = q.replace(/#[a-z0-9_-]+/g, "").trim();
      result = result.filter(n => {
        const tags = Array.isArray(n.tags) ? n.tags.map(x => String(x).toLowerCase()) : [];
        if (tagTokens.length && !tagTokens.every(tk => tags.includes(tk))) return false;
        if (!rest) return true;
        return (
          n.title?.toLowerCase().includes(rest) ||
          n.content?.toLowerCase().includes(rest) ||
          n.category?.toLowerCase().includes(rest) ||
          n.subcategory?.toLowerCase().includes(rest) ||
          tags.some(t => t.includes(rest))
        );
      });
    }
    if (activeTag) {
      const at = String(activeTag).toLowerCase();
      result = result.filter(n => {
        const tags = Array.isArray(n.tags) ? n.tags.map(x => String(x).toLowerCase()) : [];
        return tags.includes(at);
      });
    }
    // Hierarchy Jump: keep only notes whose category_path (or legacy
    // category/subcategory) starts with the pinned filter prefix.
    if (Array.isArray(activePathFilter) && activePathFilter.length > 0) {
      const prefix = activePathFilter.map((s) => String(s || "").trim()).filter(Boolean);
      result = result.filter((n) => {
        const modern = Array.isArray(n.category_path) ? n.category_path : null;
        const legacy = [n.category, n.subcategory].filter((s) => s && String(s).trim());
        const path = (modern && modern.length > 0 ? modern : legacy)
          .map((s) => String(s || "").trim())
          .filter(Boolean);
        if (path.length < prefix.length) return false;
        return prefix.every((seg, i) => path[i] === seg);
      });
    }
    // LEFT-DROPDOWN filter — `filterBy` covers date-range buckets plus
    // the new "Uncategorized" view. "Uncategorized" is display-only:
    // it filters tiles that carry NO category, NO subcategory, and NO
    // category_path segments. It does NOT create any container, does
    // NOT modify tile records, and does NOT alter pinned state. Pinned
    // tiles that happen to qualify still surface (per the pinned rail's
    // own render path); the normal category/subcategory rails are
    // simply empty under this filter because no tile matches.
    if (filterBy === "uncategorized") {
      result = result.filter((n) => {
        const legacyCat = String(n.category || "").trim();
        const legacySub = String(n.subcategory || "").trim();
        const pathLen = Array.isArray(n.category_path)
          ? n.category_path.filter((s) => String(s || "").trim()).length
          : 0;
        return !legacyCat && !legacySub && pathLen === 0;
      });
    } else if (filterBy !== "all" && filterBy !== "archived" && filterBy !== "trash") {
      result = result.filter(n => {
        const date = parseISO(n.created_at);
        if (filterBy === "today") return isToday(date);
        if (filterBy === "week") return isThisWeek(date);
        if (filterBy === "month") return isThisMonth(date);
        return true;
      });
    }
    // Comparator used by the "Custom Priority" multi-level sort. Each
    // rule is one of the existing single-mode sort ids from
    // CUSTOM_PRIORITY_RULES. Rules are consulted in order; the first
    // one that returns non-zero wins, so later rules act as tie-
    // breakers, matching the spec ("Rule #1 first, Rule #2 next, ..."). 
    const compareByRule = (rule, a, b) => {
      switch (rule) {
        case "newest":          return new Date(b.created_at) - new Date(a.created_at);
        case "oldest":          return new Date(a.created_at) - new Date(b.created_at);
        case "a-z":             return (a.title || "").localeCompare(b.title || "");
        case "z-a":             return (b.title || "").localeCompare(a.title || "");
        case "recently-viewed": return new Date(b.last_viewed || b.updated_at) - new Date(a.last_viewed || a.updated_at);
        case "viewed-oldest":   return new Date(a.last_viewed || a.updated_at) - new Date(b.last_viewed || b.updated_at);
        case "recently-edited": return new Date(b.updated_at) - new Date(a.updated_at);
        case "edited-oldest":   return new Date(a.updated_at) - new Date(b.updated_at);
        case "category":        return (a.category || "").localeCompare(b.category || "");
        default:                return 0;
      }
    };
    const priorityRules = Array.isArray(settings?.custom_sort_rules) ? settings.custom_sort_rules : [];
    result.sort((a, b) => {
      switch (sortBy) {
        case "custom":            return (a.order || 0) - (b.order || 0);
        case "priority": {
          for (const r of priorityRules) {
            const cmp = compareByRule(r, a, b);
            if (cmp !== 0) return cmp;
          }
          return 0;
        }
        case "newest":            return new Date(b.created_at) - new Date(a.created_at);
        case "oldest":            return new Date(a.created_at) - new Date(b.created_at);
        case "a-z":               return (a.title || "").localeCompare(b.title || "");
        case "z-a":               return (b.title || "").localeCompare(a.title || "");
        case "recently-viewed":   return new Date(b.last_viewed || b.updated_at) - new Date(a.last_viewed || a.updated_at);
        case "viewed-oldest":     return new Date(a.last_viewed || a.updated_at) - new Date(b.last_viewed || b.updated_at);
        case "recently-edited":   return new Date(b.updated_at) - new Date(a.updated_at);
        case "edited-oldest":     return new Date(a.updated_at) - new Date(b.updated_at);
        case "category":          return (a.category || "").localeCompare(b.category || "");
        default:                  return 0;
      }
    });
    return result;
  }, [notes, searchQuery, filterBy, sortBy, activeTag, autoLock.panic, autoLock.safeCategory, activePathFilter, settings?.custom_sort_rules]);

  // Prepare the ID-based hierarchy's Home data boundary from the exact same
  // filtered note collection used by the legacy Home renderer. Archived and
  // Trashed views are deliberately excluded from this Home-only projection.
  // This is data preparation only: the existing renderer remains active.
  const homeHierarchyRenderData = useMemo(() => {
    const eligibleHomeNotes = filterBy === "archived" || filterBy === "trash"
      ? []
      : processedNotes;
    return buildHomeHierarchyRenderData(
      savedHierarchyRenderData.renderTree,
      eligibleHomeNotes,
      savedHierarchyRenderData.hierarchyData
    );
  }, [
    savedHierarchyRenderData.renderTree,
    savedHierarchyRenderData.hierarchyData,
    processedNotes,
    filterBy,
  ]);
  const { grouped, uncategorized } = useMemo(() => {
    const map = new Map();
    const uncat = [];
    processedNotes.forEach(n => {
      if (n.pinned) return; // shown in the dedicated pinned rail
      // Prefer the modern `category_path[0]` as the top-level bucket
      // key — it's the source of truth for hierarchy. Falls back to
      // the legacy `category` field for older notes that never got a
      // path array (or a migration edge case where `category` is
      // empty but the path still carries the parent). This is what
      // keeps a 4-level path like [Main, A, B, C] visible under Main
      // even if legacy fields got out of sync.
      const legacyCat = String(n.category || "").trim();
      const pathTop = Array.isArray(n.category_path) && n.category_path.length > 0
        ? String(n.category_path[0] || "").trim()
        : "";
      const catName = legacyCat || pathTop;
      if (catName) {
        if (!map.has(catName)) map.set(catName, []);
        map.get(catName).push(n);
      } else {
        uncat.push(n);
      }
    });
    // "Keep pack visible when empty" — if the setting is on, seed the
    // grouped map with every category name we've ever seen (from
    // `category_order`, `sticky_categories`, and the full notes list
    // including pinned + filtered-out notes) so empty packs stay on
    // screen as drop-only destinations. Users can drop tiles into
    // them without the pack disappearing.
    if (settings?.keep_empty_categories) {
      const savedOrder = Array.isArray(settings?.category_order) ? settings.category_order : [];
      const sticky = Array.isArray(settings?.sticky_categories) ? settings.sticky_categories : [];
      const everSeen = new Set();
      for (const n of notes) {
        if (n?.archived_at || n?.deleted_at) continue;
        if (n?.category && n.category.trim()) everSeen.add(n.category.trim());
      }
      for (const name of [...savedOrder, ...sticky, ...everSeen]) {
        if (name && name.trim() && !map.has(name)) map.set(name, []);
      }
    }
    // Respect user-defined category order stored in settings
    const savedOrder = Array.isArray(settings?.category_order) ? settings.category_order : [];
    const pinnedTop = Array.isArray(settings?.pinned_categories) ? settings.pinned_categories : [];
    const pinnedSet = new Set(pinnedTop);
    const entries = Array.from(map.entries());
    entries.sort(([a], [b]) => {
      // Pinned-to-top always wins — bubble above everything else.
      const aPin = pinnedSet.has(a);
      const bPin = pinnedSet.has(b);
      if (aPin && !bPin) return -1;
      if (bPin && !aPin) return 1;
      if (aPin && bPin) {
        // Both pinned — preserve the order the user pinned them in.
        return pinnedTop.indexOf(a) - pinnedTop.indexOf(b);
      }
      const ai = savedOrder.indexOf(a);
      const bi = savedOrder.indexOf(b);
      if (ai === -1 && bi === -1) return a.localeCompare(b);
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
    return { grouped: entries, uncategorized: uncat };
  }, [processedNotes, settings, notes]);

  const pinnedNotes = useMemo(
    () => processedNotes.filter(n => n.pinned),
    [processedNotes]
  );

  // Number of currently-pinned categories that actually exist in the
  // rendered `grouped` list. Drives the yellow "Pinned N categories"
  // section header that sits above the first pinned category row.
  const pinnedCategoryCount = useMemo(() => {
    const pinned = Array.isArray(settings?.pinned_categories) ? settings.pinned_categories : [];
    const set = new Set(pinned);
    return grouped.filter(([n]) => set.has(n)).length;
  }, [grouped, settings]);

  // Pinned subcategory paths (each = array of strings). A subcategory
  // is any node with path.length >= 2. Duplicates are keyed by joined
  // string. Only paths whose notes still exist are kept for display.
  const pinnedSubcategoryPathKey = categoryPathKey;
  const pinnedSubcategoryPaths = useMemo(() => {
    const raw = Array.isArray(settings?.pinned_subcategory_paths) ? settings.pinned_subcategory_paths : [];
    return raw
      .map((p) => (Array.isArray(p) ? p.map((s) => String(s || "").trim()).filter(Boolean) : []))
      .filter((p) => p.length >= 2);
  }, [settings]);
  const pinnedSubcategoryKeys = useMemo(() => {
    const s = new Set();
    for (const p of pinnedSubcategoryPaths) s.add(pinnedSubcategoryPathKey(p));
    return s;
  }, [pinnedSubcategoryPaths]);
  // Pinned shortcut counts are based on all active notes, not the current
  // Home search/date/tag/path-filtered list. This keeps counts stable while
  // the user browses other views.
  const pinnedSubcategoryBuckets = useMemo(
    () => getPinnedSubcategoryBuckets(pinnedSubcategoryPaths, notes),
    [pinnedSubcategoryPaths, notes]
  );
  const pinnedSubcategoryCount = pinnedSubcategoryBuckets.length;

  // Every unique tag across active notes — used for autocomplete in NoteModal
  // and for the InsightsModal top-tag cloud.
  const allTags = useMemo(() => {
    const set = new Set();
    for (const n of notes) {
      if (n.archived_at || n.deleted_at) continue;
      const tags = Array.isArray(n.tags) ? n.tags : [];
      for (const raw of tags) {
        const t = String(raw || "").trim().toLowerCase();
        if (t) set.add(t);
      }
    }
    return Array.from(set).sort();
  }, [notes]);

  // Every unique nested category path across active notes — powers the
  // depth-aware suggestions in the CategoryPathAccordion inside NoteModal.
  // We deduplicate by joined string but return the underlying arrays.
  const existingPaths = useMemo(() => {
    const seen = new Map();
    for (const n of notes) {
      if (n.archived_at || n.deleted_at) continue;
      const modern = Array.isArray(n.category_path) ? n.category_path : null;
      const legacy = [n.category, n.subcategory].filter((s) => s && String(s).trim());
      const path = (modern && modern.length > 0 ? modern : legacy)
        .map((s) => String(s || "").trim())
        .filter(Boolean);
      if (path.length === 0) continue;
      const key = categoryPathKey(path);
      if (!seen.has(key)) seen.set(key, path);
    }
    return Array.from(seen.values());
  }, [notes]);

  const exportToPDF = async () => {
    // Optional biometric gate before exporting
    const toggles = await SecurityService.getToggles();
    const method = await SecurityService.getMethod();
    if (toggles.requireAuthExport && method === "biometric") {
      const ok = await SecurityService.verifyBiometric();
      if (!ok) { toast.error("Authentication failed"); return; }
    }
    const doc = new jsPDF();
    let y = 15;
    doc.setFontSize(18); doc.text(settings?.company_name || "Iron Rabbit", 15, y); y += 10;
    doc.setFontSize(9); doc.text(`Exported: ${format(new Date(), "MMM d, yyyy HH:mm")}`, 15, y); y += 10;
    processedNotes.forEach((note) => {
      if (y > 270) { doc.addPage(); y = 15; }
      doc.setFontSize(12);
      doc.setTextColor(NOTE_COLORS.find(c => c.name === note.color)?.accent || "#000");
      doc.text(note.title || "Untitled", 15, y); y += 6;
      doc.setFontSize(8); doc.setTextColor(100);
      doc.text(`${format(new Date(note.created_at), "MMM d, yyyy HH:mm")}${note.category ? ` | ${note.category}` : ''}`, 15, y); y += 5;
      doc.setFontSize(10); doc.setTextColor(0);
      doc.splitTextToSize(note.content || "", 180).forEach(line => {
        if (y > 280) { doc.addPage(); y = 15; }
        doc.text(line, 15, y); y += 5;
      });
      y += 8;
    });
    doc.save(`${settings?.company_name || "notes"}-${format(new Date(), "yyyy-MM-dd")}.pdf`);
    toast.success("PDF exported!");
  };

  const openEditModal            = (note) => {
    // Launcher tiles bypass the note editor and jump straight into the
    // corresponding dedicated workspace. We also detect it via the
    // pack_id + title combo so existing installs work without re-applying.
    if (
      note?.special_action === "open_restaurants_galore" ||
      (note?.pack_id === "restaurants-galore" && note?.title === "Restaurants Galore")
    ) {
      setRestaurantsGaloreOpen(true);
      haptic("tap");
      return;
    }
    // AI Tools pack (and any future pack) — tiles with `special_action:
    // "open_external_url"` open their canonical URL in a new tab/window
    // via window.open. `noopener,noreferrer` isolates the target page so
    // it can't reach back into Iron Rabbit. Keeps the rest of tile
    // behaviour identical for every other tile in the app.
    if (note?.special_action === "open_external_url") {
      const url = note?.url || note?.external_url;
      if (url) {
        try { window.open(url, "_blank", "noopener,noreferrer"); } catch { /* noop */ }
        haptic("tap");
        return;
      }
    }
    
    // HIERARCHY ACCORDION REDESIGN: Save current scroll position before opening Edit Text
    if (hierarchyScrollRef.current) {
      setHierarchyScrollPosition(hierarchyScrollRef.current.scrollTop || 0);
    }
    
    setEditingNote(note); setNoteModalOpen(true);
  };
  const openFullScreen           = (note) => {
    // Route full-screen taps on launcher tiles to the workspace too.
    if (
      note?.special_action === "open_restaurants_galore" ||
      (note?.pack_id === "restaurants-galore" && note?.title === "Restaurants Galore")
    ) {
      setRestaurantsGaloreOpen(true);
      haptic("tap");
      return;
    }
    if (note?.special_action === "open_external_url") {
      const url = note?.url || note?.external_url;
      if (url) {
        try { window.open(url, "_blank", "noopener,noreferrer"); } catch { /* noop */ }
        haptic("tap");
        return;
      }
    }
    setFullScreenNote(note);
  };
  const openShareModal           = (note) => { setSharingNote(note); setShareModalOpen(true); };
  const openCalculatorWithCallback = (cb)   => { setCalculatorCallback(() => cb); setCalculatorOpen(true); };

  if (loading) {
    return (
      <div className={`min-h-screen flex items-center justify-center ${isDark ? 'bg-[#020617]' : 'bg-gray-50'}`}>
        <div className={`flex items-center gap-2 ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>
          <div className="w-5 h-5 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
          Loading...
        </div>
      </div>
    );
  }

  // ---------- Render ----------

  const renderPinnedRail = () => {
    if (pinnedNotes.length === 0) return null;
    return (
      <div className="mb-4" data-testid="pinned-rail">
        <CategoryHeader
          title="Pinned"
          notes={pinnedNotes}
          pinned
          isDark={isDark}
          onToggle={togglePinnedTilesSection}
          isOpen={pinnedTilesSectionOpen}
          frameTone="blue"
        />
        <AccordionBody open={pinnedTilesSectionOpen}>
          {viewMode === "icon" ? (
            <div className="notes-grid" style={gridStyle}>
              {pinnedNotes.map(note => (
                <NoteTile key={note.id} note={note} onOpen={openFullScreen} onEdit={openEditModal} onDelete={handleDeleteNote} isDark={isDark} selectMode={inSelectMode} selected={isSelected(note.id)} onToggleSelect={toggleSelect} />
              ))}
            </div>
          ) : (
            <div>
              {pinnedNotes.map(note => (
                <AccordionNoteItem
                  key={note.id}
                  note={note}
                  onEdit={openEditModal}
                  onDelete={handleDeleteNote}
                  onShare={openShareModal}
                  onFullScreen={openFullScreen}
                  onTogglePin={handleTogglePin}
                  isDark={isDark}
                />
              ))}
            </div>
          )}
        </AccordionBody>
      </div>
    );
  };

  // Format a pinned subcategory path for the Green rail header:
  //   len == 2  →  "Category / SubName"
  //   len >= 3  →  "Category / … / DirectParent / SubName"
  const formatPinnedSubLabel = (path) => {
    const p = Array.isArray(path) ? path : [];
    if (p.length <= 1) return p.join(" / ");
    if (p.length === 2) return `${p[0]} / ${p[1]}`;
    return `${p[0]} / … / ${p[p.length - 2]} / ${p[p.length - 1]}`;
  };

  // Always-visible Yellow rail header for pinned CATEGORIES. Renders
  // with "0 categories" and a friendly hint when no category is pinned,
  // so the user has a consistent visual anchor and can confirm that a
  // pin tap actually landed something into the pinned bucket.
  const renderPinnedCategoriesHeader = (testId = "pinned-categories-rail") => {
    const YELLOW_ACCENT = "linear-gradient(135deg, #f59e0b 0%, #eab308 100%)";
    const isEmpty = pinnedCategoryCount === 0;
    return (
      <div className="mb-2" data-testid={testId}>
        <CategoryHeader
          title="Pinned"
          count={pinnedCategoryCount}
          countNoun={{ singular: "category", plural: "categories" }}
          accent={YELLOW_ACCENT}
          pinned
          isDark={isDark}
          onToggle={togglePinnedCatsSection}
          isOpen={pinnedCatsSectionOpen}
          frameTone="yellow"
        />
        {isEmpty && pinnedCatsSectionOpen && (
          <div
            className={`mt-1 mb-3 text-xs px-3 py-3 rounded-md border border-dashed ${
              isDark ? "text-slate-400 border-white/10 bg-white/[0.02]" : "text-gray-500 border-gray-200 bg-gray-50"
            }`}
            data-testid="pinned-categories-empty"
          >
            No categories pinned yet — tap the pin icon on any category
            header below to bring it up here.
          </div>
        )}
      </div>
    );
  };

  const renderPinnedSubcategoriesRail = (includePermanentHierarchy = false) => {
    const GREEN_ACCENT = "linear-gradient(135deg, #10b981 0%, #14b8a6 100%)";
    const hierarchyShortcuts = includePermanentHierarchy
      ? savedHierarchyRenderData.pinnedShortcuts
      : [];
    const isEmpty = pinnedSubcategoryBuckets.length === 0 && hierarchyShortcuts.length === 0;
    return (
      <div className="mb-4" data-testid="pinned-subcategories-rail">
        <CategoryHeader
          title="Pinned"
          count={pinnedSubcategoryCount + hierarchyShortcuts.length}
          countNoun={includePermanentHierarchy
            ? { singular: "item", plural: "items" }
            : { singular: "subcategory", plural: "subcategories" }}
          accent={GREEN_ACCENT}
          pinned
          isDark={isDark}
          onToggle={togglePinnedSubsSection}
          isOpen={pinnedSubsSectionOpen}
          frameTone="green"
        />
        <AccordionBody open={pinnedSubsSectionOpen}>
          <div>
            {isEmpty && (
              <div
                className={`text-xs px-3 py-3 rounded-md border border-dashed ${
                  isDark ? "text-slate-400 border-white/10 bg-white/[0.02]" : "text-gray-500 border-gray-200 bg-gray-50"
                }`}
                data-testid="pinned-subs-empty"
              >
                No subcategories pinned yet — open any note that lives in a
                category / subcategory and tap the pin toggle to bring the
                whole subcategory up here.
              </div>
            )}
            {pinnedSubcategoryBuckets.map(({ path, notes: bucketNotes }) => {
              const key = categoryPathKey(path);
              const label = formatPinnedSubLabel(path);
              return (
                <PinnedSubcategoryShortcut
                  key={key}
                  path={path}
                  label={label}
                  noteCount={bucketNotes.length}
                  isDark={isDark}
                  greenAccent={GREEN_ACCENT}
                  onOpen={handleJumpToPath}
                  onUnpin={handleTogglePinSubcategory}
                />
              );
            })}
            {hierarchyShortcuts.length > 0 && (
              <div
                className={`mt-2 border-t pt-2 ${isDark ? "border-white/10" : "border-gray-200"}`}
                data-testid="pinned-permanent-hierarchy"
              >
                <div className={`px-1 pb-1 text-[10px] font-semibold uppercase tracking-wide ${isDark ? "text-slate-400" : "text-gray-500"}`}>
                  Permanent hierarchy
                </div>
                {hierarchyShortcuts.map(shortcut => (
                  <PinnedHierarchyShortcut
                    key={shortcut.nodeId}
                    shortcut={shortcut}
                    isDark={isDark}
                    onOpen={handleOpenSavedHierarchyPin}
                    onUnpin={handleUnpinSavedHierarchyNode}
                  />
                ))}
              </div>
            )}
          </div>
        </AccordionBody>
      </div>
    );
  };

  const renderNotes = () => {
    if (processedNotes.length === 0 &&
        !shouldUsePermanentHomeHierarchy({
          groupByCategory,
          viewMode,
          filterBy,
          tree: homeHierarchyRenderData.tree,
        })) {
      // Special-case the Uncategorized filter with a friendlier
      // "You're clean — no loose tiles" empty-state. This is purely
      // visual: no Uncategorized container is created here — the
      // filter simply matched zero existing tiles that have no
      // category, no subcategory, and no category_path.
      if (filterBy === "uncategorized" && !searchQuery) {
        return (
          <div className="text-center py-12" data-testid="uncategorized-empty-state">
            <img
              src="/icon-192.png"
              alt="Iron Rabbit"
              className="mx-auto mb-4 w-20 h-20 opacity-70 select-none"
              style={{ filter: "drop-shadow(0 8px 24px rgba(180, 90, 40, 0.25))" }}
            />
            <p className={`text-base font-medium mb-1 ${isDark ? 'text-slate-200' : 'text-gray-800'}`}>
              You're clean — no loose tiles
            </p>
            <p className={`text-xs ${isDark ? 'text-slate-500' : 'text-gray-500'}`}>
              Every tile is filed under a Category or Subcategory.
            </p>
          </div>
        );
      }
      const emptyCopy = searchQuery
        ? `No matches for "${searchQuery}"`
        : filterBy === "today" ? "Nothing scheduled today"
        : filterBy === "week"  ? "Nothing this week"
        : filterBy === "month" ? "Nothing this month"
        : t("app.empty_title");
      return (
        <div className="text-center py-12">
          {/* Empty-state glyph. Used to be <img src="/icon-192.png"> which
              also drives the inline boot splash in index.html — in Chrome
              Incognito / any first-load with no notes, both rabbits shared
              a ~1.3s overlap window (splash still fading while React
              painted this rabbit underneath), so the user perceived the
              app icon "appearing twice". Swapping to a semantically-
              appropriate NotebookPen glyph keeps the empty state visually
              weighted without reusing the branded startup artwork. */}
          <NotebookPen
            className={`mx-auto mb-4 w-16 h-16 opacity-60 select-none ${isDark ? 'text-slate-500' : 'text-gray-400'}`}
            strokeWidth={1.5}
            data-testid="empty-state-glyph"
          />
          <p className={`text-sm mb-4 ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>{emptyCopy}</p>
          {!searchQuery && filterBy === "all" && (
            <Button onClick={() => { setEditingNote(null); setNoteModalOpen(true); haptic("tap"); }} size="sm" className="bg-indigo-500 hover:bg-indigo-600 text-white">
              <Plus className="w-4 h-4 mr-1" /> {t("app.create_first")}
            </Button>
          )}
          <p className={`text-xs mt-6 font-mono ${isDark ? 'text-slate-600' : 'text-gray-400'} hidden md:block`}>
            {t("app.shortcuts_hint")}
          </p>
        </div>
      );
    }

    if (viewMode === "icon") {
      if (groupByCategory) {
        // Build the pack list for the shared dnd-kit context. Every
        // rendered pack (categorised + uncategorised) contributes one
        // SortableContext so tiles can move across pack boundaries.
        const allPacks = [
          ...grouped.map(([cat, items]) => ({ id: cat, notes: items })),
          ...(uncategorized.length > 0 ? [{ id: "", notes: uncategorized }] : []),
        ];
        return (
          <DragDropContext onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
            <SortableTilesProvider
              packs={allPacks}
              onWithinPackReorder={(packId, _from, _to, next) => {
                const pack = allPacks.find((p) => p.id === packId);
                handleSortableReorder(pack ? pack.notes : next, next);
              }}
              onCrossPackMove={handleCrossPackMove}
              isDark={isDark}
              selectMode={inSelectMode}
              isSelected={isSelected}
              onToggleSelect={toggleSelect}
              onOpen={openFullScreen}
              onEdit={openEditModal}
              onDelete={handleDeleteNote}
            >
            {(api) => (
              <>
            <Droppable droppableId="category-list-grid" type="category">
              {(catProv) => (
                <div ref={catProv.innerRef} {...catProv.droppableProps} data-testid="notes-icon-grouped">
                  {renderPinnedCategoriesHeader("pinned-categories-rail-icon")}
                  {pinnedCategoryCount > 0 && (
                    <AccordionBody open={pinnedCatsSectionOpen} openDuration={GRID_ACCORDION_OPEN_MS} closeDuration={GRID_ACCORDION_CLOSE_MS}>
                      {grouped.slice(0, pinnedCategoryCount).map(([cat, items], pIdx) => (
                        <Draggable key={cat} draggableId={`cat-${cat}`} index={pIdx}>
                          {(catDp, catSnap) => {
                            // Tile packs used to skip the accordion when
                            // `pack_accordion_mode === "off"`. Users found
                            // that inconsistent — every other category on
                            // Home is collapsible, so packs should be too.
                            // The setting now only controls the initial
                            // open/closed state, never whether the toggle
                            // exists.
                            const packKey = items.find((n) => n?.pack_id)?.pack_id || cat;
                            const open = isPackOpen(packKey);
                            return (
                              <div
                                ref={catDp.innerRef}
                                {...catDp.draggableProps}
                                className={`mb-5 ${catSnap.isDragging ? "opacity-90 shadow-2xl ring-2 ring-indigo-400/60 rounded-lg" : ""}`}
                              >
                                <CategoryHeader
                                  title={cat}
                                  notes={items}
                                  isDark={isDark}
                                  dragHandleProps={catDp.dragHandleProps}
                                  onToggle={() => togglePackOpen(packKey)}
                                  isOpen={open}
                                  isPinnedTop
                                  onTogglePinTop={() => handleTogglePinTop(cat)}
                                  onDeleteCategory={() => openDeleteCategoryConfirm(cat)}
                                  hierarchyPath={(() => {
                                    // Find the deepest category_path in this group to show complete hierarchy
                                    let deepest = [cat];
                                    for (const note of items) {
                                      const path = Array.isArray(note.category_path) ? note.category_path : [];
                                      if (path.length > deepest.length) {
                                        deepest = path;
                                      }
                                    }
                                    return deepest;
                                  })()}
                                  onJumpToPath={handleJumpToPath}
                                />
                                <AccordionBody open={open} openDuration={GRID_ACCORDION_OPEN_MS} closeDuration={GRID_ACCORDION_CLOSE_MS}>
                                  <api.Section
                                    pack={{ id: cat, notes: items }}
                                    gridStyle={gridStyle}
                                    testId={`sortable-tiles-${cat}`}
                                  />
                                </AccordionBody>
                              </div>
                            );
                          }}
                        </Draggable>
                      ))}
                    </AccordionBody>
                  )}
                  {renderPinnedSubcategoriesRail()}
                  {grouped.slice(pinnedCategoryCount).map(([cat, items], uIdx) => {
                    const catIdx = pinnedCategoryCount + uIdx;
                    return (
                    <Draggable key={cat} draggableId={`cat-${cat}`} index={catIdx}>
                      {(catDp, catSnap) => {
                        // Tile packs always render with the accordion —
                        // `pack_accordion_mode` only affects the initial
                        // open/closed state (see `isPackOpen`).
                        const packKey = items.find((n) => n?.pack_id)?.pack_id || cat;
                        const open = isPackOpen(packKey);
                        return (
                        <div
                          ref={catDp.innerRef}
                          {...catDp.draggableProps}
                          className={`mb-5 ${catSnap.isDragging ? "opacity-90 shadow-2xl ring-2 ring-indigo-400/60 rounded-lg" : ""}`}
                        >
                          <CategoryHeader
                            title={cat}
                            notes={items}
                            isDark={isDark}
                            dragHandleProps={catDp.dragHandleProps}
                            onToggle={() => togglePackOpen(packKey)}
                            isOpen={open}
                            isPinnedTop={false}
                            onTogglePinTop={() => handleTogglePinTop(cat)}
                            onDeleteCategory={() => openDeleteCategoryConfirm(cat)}
                            hierarchyPath={(() => {
                              // Find the deepest category_path in this group to show complete hierarchy
                              let deepest = [cat];
                              for (const note of items) {
                                const path = Array.isArray(note.category_path) ? note.category_path : [];
                                if (path.length > deepest.length) {
                                  deepest = path;
                                }
                              }
                              return deepest;
                            })()}
                            onJumpToPath={handleJumpToPath}
                          />
                          <AccordionBody open={open} openDuration={GRID_ACCORDION_OPEN_MS} closeDuration={GRID_ACCORDION_CLOSE_MS}>
                            <api.Section
                              pack={{ id: cat, notes: items }}
                              gridStyle={gridStyle}
                              testId={`sortable-tiles-${cat}`}
                            />
                          </AccordionBody>
                        </div>
                        );
                      }}
                    </Draggable>
                    );
                  })}
                  {catProv.placeholder}
                </div>
              )}
            </Droppable>
            {uncategorized.length > 0 && (
              <div>
                {grouped.length > 0 && (
                  <CategoryHeader
                    title="Uncategorized"
                    notes={uncategorized}
                    isDark={isDark}
                    onToggle={toggleUncategorized}
                    isOpen={uncategorizedOpen}
                  />
                )}
                <AccordionBody open={grouped.length === 0 || uncategorizedOpen} openDuration={GRID_ACCORDION_OPEN_MS} closeDuration={GRID_ACCORDION_CLOSE_MS}>
                  <api.Section
                    pack={{ id: "", notes: uncategorized }}
                    gridStyle={gridStyle}
                    testId="notes-icon-uncategorized"
                  />
                </AccordionBody>
              </div>
            )}
              </>
            )}
            </SortableTilesProvider>
          </DragDropContext>
        );
      }
      return (
        <SortableTileGrid
          notes={processedNotes}
          onReorder={(_from, _to, next) => handleSortableReorder(processedNotes, next)}
          isDark={isDark}
          selectMode={inSelectMode}
          isSelected={isSelected}
          onToggleSelect={toggleSelect}
          onOpen={openFullScreen}
          onEdit={openEditModal}
          gridStyle={gridStyle}
          testId="notes-icon-flat"
        />
      );
    }

    // List view
    if (sortBy === "custom" && !groupByCategory) {
      return (
        <DragDropContext onDragEnd={handleDragEnd}>
          <Droppable droppableId="notes">
            {(provided) => (
              <div {...provided.droppableProps} ref={provided.innerRef}>
                {processedNotes.map((note, index) => (
                  <Draggable key={note.id} draggableId={note.id} index={index} isDragDisabled={inSelectMode}>
                    {(prov, snap) => (
                      <div ref={prov.innerRef} {...prov.draggableProps}>
                        <AccordionNoteItem
                          note={note}
                          onEdit={openEditModal}
                          onDelete={handleDeleteNote}
                          onShare={openShareModal}
                          onFullScreen={openFullScreen}
                          onTogglePin={handleTogglePin}
                          isDark={isDark}
                          dragHandleProps={prov.dragHandleProps}
                          isDragging={snap.isDragging}
                          selectMode={inSelectMode}
                          selected={isSelected(note.id)}
                          onToggleSelect={toggleSelect}
                          onSwipeSelect={handleSwipeSelect}
                        />
                      </div>
                    )}
                  </Draggable>
                ))}
                {provided.placeholder}
              </div>
            )}
          </Droppable>
        </DragDropContext>
      );
    }

    // Activate the permanent-ID renderer only in grouped List View and
    // only after a saved hierarchy tree exists. Keep the legacy renderer as
    // the safe fallback for empty/uninitialized hierarchy storage.
    if (shouldUsePermanentHomeHierarchy({
      groupByCategory,
      viewMode,
      filterBy,
      tree: homeHierarchyRenderData.tree,
    })) {
      const handleSavedHierarchyAccordion = async (nodeId, isOpen) => {
        try {
          await savedHierarchyRenderData.setAccordionOpen(nodeId, isOpen);
        } catch (error) {
          toast.error(error?.message || "Could not save hierarchy section state.");
          await savedHierarchyRenderData.reload();
        }
      };
      const handleSavedHierarchyPin = async (nodeId, isPinned) => {
        try {
          await savedHierarchyRenderData.setPinned(nodeId, isPinned);
        } catch (error) {
          toast.error(error?.message || "Could not update hierarchy pin.");
          await savedHierarchyRenderData.reload();
        }
      };
      const handleReportHierarchyGlitch = (nodeId) => {
        const context = buildHierarchyGlitchContext(
          savedHierarchyRenderData.hierarchyData,
          nodeId
        );
        if (!context) {
          toast.error("Could not identify that hierarchy item for the glitch report.");
          return;
        }
        setHierarchyGlitchContext(context);
      };

      const handleSavedHierarchyTrash = async (nodeId) => {
        await performHierarchyTrashAction({
          nodeId,
          trashNode: savedHierarchyRenderData.trashNode,
          openTrash: () => setHierarchyTrashOpen(true),
          showSuccess: () => toast.success("Moved to Hierarchy Trash", {
            action: {
              label: "View Trash",
              onClick: () => setHierarchyTrashOpen(true),
            },
          }),
          showError: (error) => toast.error(
            error?.message || "Could not move hierarchy item to Trash."
          ),
          reload: savedHierarchyRenderData.reload,
        });
      };

      return (
        <div
          data-testid="notes-grouped-permanent-hierarchy"
          style={{ paddingBlockEnd: "max(0px, calc(5.5rem - var(--ir-space-6, 1.5rem)))" }}
        >
          {renderPinnedCategoriesHeader("pinned-categories-rail")}
          {renderPinnedSubcategoriesRail(true)}
          <HomeHierarchyIntegration
            renderData={homeHierarchyRenderData}
            isDark={isDark}
            hierarchySnapshot={savedHierarchyRenderData.hierarchyData}
            loadError={savedHierarchyRenderData.error}
            onRetry={savedHierarchyRenderData.reload}
            onMoveNode={savedHierarchyRenderData.moveNode}
            onCreateNode={savedHierarchyRenderData.createNode}
            onRenameNode={savedHierarchyRenderData.renameNode}
            onToggleAccordion={handleSavedHierarchyAccordion}
            onToggleNodePin={handleSavedHierarchyPin}
            onTrashNode={handleSavedHierarchyTrash}
            onReportGlitch={handleReportHierarchyGlitch}
            pendingPinnedNodeId={pendingPinnedHierarchyNodeId}
            onPinnedNodeOpened={clearPendingPinnedHierarchyNode}
            uncategorizedOpen={uncategorizedOpen}
            onToggleUncategorized={toggleUncategorized}
            noteItemProps={{
              onEdit: openEditModal,
              onDelete: handleDeleteNote,
              onShare: openShareModal,
              onFullScreen: openFullScreen,
              onTogglePin: handleTogglePin,
              selectMode: inSelectMode,
              isNoteSelected: isSelected,
              onToggleSelect: toggleSelect,
              onSwipeSelect: handleSwipeSelect,
              highlightNoteId,
              onClearHighlight: clearHighlight,
            }}
          />
        </div>
      );
    }

    if (groupByCategory) {
      return (
        <DragDropContext onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
          <Droppable droppableId="category-list" type="category">
            {(catProv) => (
              <div ref={catProv.innerRef} {...catProv.droppableProps} data-testid="notes-grouped">
                {renderPinnedCategoriesHeader("pinned-categories-rail")}
                {pinnedCategoryCount > 0 && (
                  <AccordionBody open={pinnedCatsSectionOpen}>
                    {grouped.slice(0, pinnedCategoryCount).map(([cat, items], pIdx) => (
                      <Draggable key={cat} draggableId={`cat-${cat}`} index={pIdx}>
                        {(prov, snap) => (
                          <div ref={prov.innerRef} {...prov.draggableProps}>
                            <CategoryGroup
                              category={cat}
                              notes={items}
                              onEdit={openEditModal}
                              onDelete={handleDeleteNote}
                              onShare={openShareModal}
                              onFullScreen={openFullScreen}
                              onTogglePin={handleTogglePin}
                              isDark={isDark}
                              dragHandleProps={prov.dragHandleProps}
                              isDragging={snap.isDragging}
                              selectMode={inSelectMode}
                              isSelected={isSelected}
                              onToggleSelect={toggleSelect}
                              onSwipeSelect={handleSwipeSelect}
                              isPinnedTop
                              onTogglePinTop={() => handleTogglePinTop(cat)}
                              pinnedSubKeys={pinnedSubcategoryKeys}
                              onTogglePinSub={handleTogglePinSubcategory}
                              onDeleteCategory={openDeleteCategoryConfirm}
                              onDeleteSubcategory={openDeleteSubcategoryConfirm}
                              onJumpToPath={handleJumpToPath}
                              highlightCategoryPath={highlightCategoryPath}
                              highlightNoteId={highlightNoteId}
                              onClearHighlight={clearHighlight}
                              isOpen={hierarchyOpenPaths.has(cat)}
                              onToggleOpen={handleToggleAccordion}
                              hierarchyOpenPaths={hierarchyOpenPaths}
                            />
                          </div>
                        )}
                      </Draggable>
                    ))}
                  </AccordionBody>
                )}
                {renderPinnedSubcategoriesRail()}
                {grouped.slice(pinnedCategoryCount).map(([cat, items], uIdx) => {
                  const index = pinnedCategoryCount + uIdx;
                  return (
                  <Draggable key={cat} draggableId={`cat-${cat}`} index={index}>
                    {(prov, snap) => (
                      <div ref={prov.innerRef} {...prov.draggableProps}>
                        <CategoryGroup
                          category={cat}
                          notes={items}
                          onEdit={openEditModal}
                          onDelete={handleDeleteNote}
                          onShare={openShareModal}
                          onFullScreen={openFullScreen}
                          onTogglePin={handleTogglePin}
                          isDark={isDark}
                          dragHandleProps={prov.dragHandleProps}
                          isDragging={snap.isDragging}
                          selectMode={inSelectMode}
                          isSelected={isSelected}
                          onToggleSelect={toggleSelect}
                          onSwipeSelect={handleSwipeSelect}
                          isPinnedTop={false}
                          onTogglePinTop={() => handleTogglePinTop(cat)}
                          pinnedSubKeys={pinnedSubcategoryKeys}
                          onTogglePinSub={handleTogglePinSubcategory}
                          onDeleteCategory={openDeleteCategoryConfirm}
                          onDeleteSubcategory={openDeleteSubcategoryConfirm}
                          onJumpToPath={handleJumpToPath}
                          highlightCategoryPath={highlightCategoryPath}
                          highlightNoteId={highlightNoteId}
                          onClearHighlight={clearHighlight}
                          isOpen={hierarchyOpenPaths.has(cat)}
                          onToggleOpen={handleToggleAccordion}
                          hierarchyOpenPaths={hierarchyOpenPaths}
                        />
                      </div>
                    )}
                  </Draggable>
                  );
                })}
                {catProv.placeholder}
                {uncategorized.length > 0 && (
                  <Droppable droppableId="notes-in-" type="note">
                    {(uncProv, uncSnap) => (
                      <div
                        ref={uncProv.innerRef}
                        {...uncProv.droppableProps}
                        data-testid="notes-uncategorized"
                        className={`rounded-lg border p-1 mt-2 transition-colors ${
                          isDark ? "border-white/10" : "border-gray-200"
                        } ${uncSnap.isDraggingOver ? (isDark ? "bg-indigo-500/10" : "bg-indigo-50") : ""}`}
                      >
                        <div className="px-1 pt-1 pb-1">
                          <CategoryHeader
                            title="Uncategorized"
                            notes={uncategorized}
                            isDark={isDark}
                            onToggle={toggleUncategorized}
                            isOpen={uncategorizedOpen}
                          />
                        </div>
                        <AccordionBody open={uncategorizedOpen}>
                        {uncategorized.map((note, idx) => (
                          <Draggable key={note.id} draggableId={`note-${note.id}`} index={idx} isDragDisabled={inSelectMode}>
                            {(prov2, snap2) => (
                              <div ref={prov2.innerRef} {...prov2.draggableProps}>
                                <AccordionNoteItem
                                  note={note}
                                  onEdit={openEditModal}
                                  onDelete={handleDeleteNote}
                                  onShare={openShareModal}
                                  onFullScreen={openFullScreen}
                                  onTogglePin={handleTogglePin}
                                  isDark={isDark}
                                  dragHandleProps={prov2.dragHandleProps}
                                  isDragging={snap2.isDragging}
                                  selectMode={inSelectMode}
                                  selected={isSelected(note.id)}
                                  onToggleSelect={toggleSelect}
                                  onSwipeSelect={handleSwipeSelect}
                                />
                              </div>
                            )}
                          </Draggable>
                        ))}
                        {uncProv.placeholder}
                        </AccordionBody>
                      </div>
                    )}
                  </Droppable>
                )}
              </div>
            )}
          </Droppable>
        </DragDropContext>
      );
    }

    return (
      <div>
        {processedNotes.map(note => (
          <AccordionNoteItem
            key={note.id}
            note={note}
            onEdit={openEditModal}
            onDelete={handleDeleteNote}
            onShare={openShareModal}
            onFullScreen={openFullScreen}
            onTogglePin={handleTogglePin}
            isDark={isDark}
            selectMode={inSelectMode}
            selected={isSelected(note.id)}
            onToggleSelect={toggleSelect}
            onSwipeSelect={handleSwipeSelect}
          />
        ))}
      </div>
    );
  };

  return (
    <QuickGuideProvider>
    <div
      className={`ir-app-shell transition-colors duration-300 ${isDark ? 'bg-[#020617]' : 'bg-gray-50'}`}
      data-testid="app-container"
    >
      {/* Toaster is mounted globally in App.js — do NOT remount here
          (previous duplicate caused every toast to render twice, defeating
          sonner's id-based dedupe). The global Toaster already handles
          all pages. If we need per-page theming, lift it to App.js. */}
      <QuickGuideModal isDark={isDark} />
      <WeeklyDigest notes={notes} />
      <InstallPrompt isDark={isDark} />

      {/* Compact Header (extracted) */}
      <AppHeader
        isDark={isDark}
        settings={settings}
        notes={notes}
        hasActiveGrocery={notes.some(n =>
          (n.category === "Grocery" || (Array.isArray(n.tags) && n.tags.includes("grocery")))
          && !n.archived_at && !n.deleted_at
        )}
        onQuickAdd={() => setQuickAddOpen(true)}
        onTilePacks={() => setTilePacksOpen(true)}
        onExportPdf={exportToPDF}
        onToggleTheme={handleToggleTheme}
        onOpenThemeChooser={() => setThemeChooserOpen(true)}
        onCalculator={() => setCalculatorOpen(true)}
        onCalendar={() => setFloatingCalendarOpen(true)}
        onLanguagePicker={() => setLanguagePickerOpen(true)}
        onInsights={() => setInsightsOpen(true)}
        onKidMode={() => setKidModeOpen(true)}
        onShoppingMode={() => setShoppingModeOpen(true)}
        onMealPlanner={() => setMealPlannerOpen(true)}
        onPantry={() => setPantryOpen(true)}
        onBarcode={() => setBarcodeOpen(true)}
        onTripJournal={() => setTripJournalOpen(true)}
        onRestaurantsGalore={() => setRestaurantsGaloreOpen(true)}
        onArchiveTrash={() => setArchiveTrashOpen(true)}
        onSettings={() => setSettingsModalOpen(true)}
        onDashboard={() => navigate("/dashboard")}
        uiBrightness={settings?.ui_brightness}
        onBrightnessChange={handleBrightnessChange}
        focusStatus={{
          active: focusActiveNow,
          manual: !!settings?.focus_mode,
          until: (typeof settings?.focus_until === "number" && Number.isFinite(settings?.focus_until) && Date.now() < settings.focus_until) ? settings.focus_until : null,
          scheduleActive: !settings?.focus_mode && !(typeof settings?.focus_until === "number" && Date.now() < settings.focus_until) && focusActiveNow,
        }}
        onCancelFocus={() => {
          // One-tap "kill Focus" from the header pill. Clears both the
          // manual toggle AND the Focus-Now timer so the pill goes
          // away immediately. Schedule is left alone — user's clearly
          // told us they want quiet later; we just override the
          // current window until the schedule's next start boundary.
          const next = { ...(settings || {}), focus_mode: false, focus_until: 0 };
          handleSaveSettings(next);
        }}
        onActivateFocus={(patch) => {
          // Header chip menu picked an activation option (30m / 1h /
          // 2h / until sunrise / manual). Merge the patch into the
          // current settings so the pill flips to its ON state on
          // the next tick.
          const next = { ...(settings || {}), ...patch };
          handleSaveSettings(next);
        }}
        focusLocation={settings?.location}
        focusSchedule={settings?.focus_schedule}
      />

      {/* 🔒 LOCKED (Home Page brightness) — see /app/memory/LOCKED_SURFACES.md
          Password required to modify: 2020
          Do NOT alter the wrapper div, the underlay div, the <main>'s
          `background`/`color`/`--ir-text` inline style, or the
          `ir-brightness-scope` class without an explicit unlock. The
          matching CSS rule lives in `index.css` under the same lock. */}
      {/* Main Content — brightness sliders on the home page.
          The `<main>` sits on the near-black app-container so a raw
          "transparent" state looked identical to opaque black. We wrap
          it in a positioned container with a subtle light underlay
          (visible in dark mode only) so BG=0 → main paints opaque black
          over the underlay, and BG=100% → main goes transparent and the
          underlay shows through. Result: a visible dim→bright fade
          scoped to the notes area, not the surrounding chrome.
          The text colour is exposed as the `--ir-text` CSS custom
          property so a targeted rule in `index.css` can force it onto
          note titles / meta text that would otherwise be locked to
          their Tailwind colour classes. */}
      <div className="relative flex-1 flex flex-col">
        <div
          aria-hidden="true"
          className={`absolute inset-0 pointer-events-none ${isDark ? 'bg-white/[0.08]' : 'bg-black/[0.03]'}`}
          data-testid="home-brightness-underlay"
        />
        <main
          ref={hierarchyScrollRef}
          className="relative ir-app-main ir-brightness-scope"
          style={{
            background: brightnessToBg(effectiveBrightness?.bg ?? 0.3),
            color: brightnessToText(effectiveBrightness?.text ?? 0.7),
            "--ir-text": brightnessToText(effectiveBrightness?.text ?? 0.7),
          }}
        >
        <AppSearchBar
          isDark={isDark}
          notes={notes}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          viewMode={viewMode}
          onChangeViewMode={handleChangeViewMode}
          filterBy={filterBy}
          onFilterChange={setFilterBy}
          sortBy={sortBy}
          onSortChange={(v) => {
            setSortBy(v);
            StorageService.saveSettings({ sort_by: v }).catch(() => {});
          }}
          activeTag={activeTag}
          onSelectTag={setActiveTag}
          groupByCategory={groupByCategory}
          onToggleGroup={() => setGroupByCategory(v => !v)}
          selectMode={selectMode}
          onEnterSelectMode={enterSelectMode}
          onClearSelection={clearSelection}
          selectedCount={selectedIds.size}
          visibleCount={processedNotes.length}
          gridColumns={settings?.grid_columns}
          onGridColumnsChange={handleGridColumnsChange}
          customSortRules={Array.isArray(settings?.custom_sort_rules) ? settings.custom_sort_rules : []}
          onCustomSortRulesChange={(next) => {
            // Persist the user's rule list to IndexedDB via the same
            // settings store used everywhere else. Deduplicate defensively
            // so a caller can never introduce the same rule twice.
            const seen = new Set();
            const clean = (Array.isArray(next) ? next : []).filter((r) => {
              if (!r || seen.has(r)) return false;
              seen.add(r);
              return true;
            });
            setSettings((prev) => ({ ...(prev || {}), custom_sort_rules: clean }));
            StorageService.saveSettings({ custom_sort_rules: clean }).catch((err) => {
              console.error("Save custom_sort_rules error:", err);
            });
          }}
        />

        {renderPinnedRail()}
        <UpcomingAlarmsRail
          notes={notes}
          isDark={isDark}
          onOpenNote={(noteId) => {
            const n = notes.find((x) => x.id === noteId);
            if (n) openEditModal(n);
          }}
        />
        <FeaturedTipStrip isDark={isDark} />
        {Array.isArray(activePathFilter) && activePathFilter.length > 0 && (
          <div
            className={`mb-3 flex items-center gap-2 rounded-full pl-3 pr-1 py-1 border shadow-sm ${
              isDark
                ? "bg-blue-500/10 border-blue-400/40 text-blue-100"
                : "bg-blue-50 border-blue-300 text-blue-800"
            }`}
            data-testid="active-path-filter-pill"
          >
            <span className={`text-[10px] uppercase tracking-wider shrink-0 ${isDark ? "text-blue-300/80" : "text-blue-600/80"}`}>
              Filtered
            </span>
            <span className="text-xs font-medium truncate flex-1" title={activePathFilter.join(" › ")}>
              {activePathFilter.join(" › ")}
            </span>
            <button
              type="button"
              onClick={() => { setActivePathFilter(null); haptic("tap"); }}
              aria-label="Clear hierarchy filter"
              className={`shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full transition-colors ${
                isDark ? "hover:bg-blue-500/20 text-blue-100" : "hover:bg-blue-100 text-blue-700"
              }`}
              data-testid="active-path-filter-clear"
            >
              <X className="w-4 h-4" strokeWidth={2.4} />
            </button>
          </div>
        )}
        {renderNotes()}
      </main>
      </div>

      {/* FAB */}
      <button
        onClick={() => { setEditingNote(null); setNoteModalOpen(true); haptic("tap"); }}
        className={`fab-button-sm ${isDark ? '' : 'light'}`}
        aria-label="Add note"
        data-testid="fab-add-note"
      >
        <Plus className="w-6 h-6" />
      </button>

      {/* All modals, dialogs, sheets and floating pills (extracted) */}
      <ThemeChooserModal
        isOpen={themeChooserOpen}
        onPick={handleThemeChooserPick}
      />
      <AppModals
        // — data —
        notes={notes}
        settings={settings}
        categories={categories}
        existingPaths={existingPaths}
        templates={templates}
        allTags={allTags}
        storageInfo={storageInfo}
        canInstallPWA={!!deferredPrompt}
        grouped={grouped}
        selectedIds={selectedIds}
        autoLock={autoLock}
        pinnedSubcategoryKeys={pinnedSubcategoryKeys}
        // — open/close state + setters —
        noteModalOpen={noteModalOpen} setNoteModalOpen={setNoteModalOpen}
        hierarchyData={savedHierarchyRenderData.hierarchyData}
        hierarchyLoading={savedHierarchyRenderData.loading}
        hierarchyError={savedHierarchyRenderData.error}
        createHierarchyMainCategory={(name, expectedSnapshot) =>
          savedHierarchyRenderData.createNode(
            { type: "M", name },
            expectedSnapshot
          )
        }
        editingNote={editingNote} setEditingNote={setEditingNote}
        calculatorOpen={calculatorOpen} setCalculatorOpen={setCalculatorOpen}
        calculatorCallback={calculatorCallback} setCalculatorCallback={setCalculatorCallback}
        shareModalOpen={shareModalOpen} setShareModalOpen={setShareModalOpen}
        sharingNote={sharingNote} setSharingNote={setSharingNote}
        settingsModalOpen={settingsModalOpen} setSettingsModalOpen={setSettingsModalOpen}
        storageCleanupOpen={storageCleanupOpen} setStorageCleanupOpen={setStorageCleanupOpen}
        storageCleanupSmart={storageCleanupSmart} setStorageCleanupSmart={setStorageCleanupSmart}
        handleReloadNotes={fetchData}
        onOpenThemeChooser={() => setThemeChooserOpen(true)}
        uiBrightness={settings?.ui_brightness}
        onBrightnessChange={handleBrightnessChange}
        focusOverrideBrightness={
          focusActiveNow
            && settings?.focus_night_visuals?.enabled
            && settings?.focus_night_visuals?.apply_to_notes !== false
            && settings?.focus_night_visuals?.ui_brightness
            ? settings.focus_night_visuals.ui_brightness
            : null
        }
        fullScreenNote={fullScreenNote} setFullScreenNote={setFullScreenNote}
        quickAddOpen={quickAddOpen} setQuickAddOpen={setQuickAddOpen}
        tilePacksOpen={tilePacksOpen} setTilePacksOpen={setTilePacksOpen}
        floatingCalendarOpen={floatingCalendarOpen} setFloatingCalendarOpen={setFloatingCalendarOpen}
        tourOpen={tourOpen}
        insightsOpen={insightsOpen} setInsightsOpen={setInsightsOpen}
        kidModeOpen={kidModeOpen} setKidModeOpen={setKidModeOpen}
        shoppingModeOpen={shoppingModeOpen} setShoppingModeOpen={setShoppingModeOpen}
        tripJournalOpen={tripJournalOpen} setTripJournalOpen={setTripJournalOpen}
        restaurantsGaloreOpen={restaurantsGaloreOpen} setRestaurantsGaloreOpen={setRestaurantsGaloreOpen}
        restaurantDirectoryOpen={restaurantDirectoryOpen} setRestaurantDirectoryOpen={setRestaurantDirectoryOpen}
        restaurantMenusOpen={restaurantMenusOpen} setRestaurantMenusOpen={setRestaurantMenusOpen}
        restaurantMealsOpen={restaurantMealsOpen} setRestaurantMealsOpen={setRestaurantMealsOpen}
        restaurantOrdersOpen={restaurantOrdersOpen} setRestaurantOrdersOpen={setRestaurantOrdersOpen}
        restaurantOrdersInitialMonth={restaurantOrdersInitialMonth}
        restaurantSpendingOpen={restaurantSpendingOpen} setRestaurantSpendingOpen={setRestaurantSpendingOpen}
        restaurantCouponsOpen={restaurantCouponsOpen} setRestaurantCouponsOpen={setRestaurantCouponsOpen}
        restaurantReviewsOpen={restaurantReviewsOpen} setRestaurantReviewsOpen={setRestaurantReviewsOpen}
        restaurantDeliveryOpen={restaurantDeliveryOpen} setRestaurantDeliveryOpen={setRestaurantDeliveryOpen}
        restaurantStaffOpen={restaurantStaffOpen} setRestaurantStaffOpen={setRestaurantStaffOpen}
        restaurantWishlistOpen={restaurantWishlistOpen} setRestaurantWishlistOpen={setRestaurantWishlistOpen}
        restaurantPhotosOpen={restaurantPhotosOpen} setRestaurantPhotosOpen={setRestaurantPhotosOpen}
        restaurantVoiceOpen={restaurantVoiceOpen} setRestaurantVoiceOpen={setRestaurantVoiceOpen}
        restaurantSearchOpen={restaurantSearchOpen} setRestaurantSearchOpen={setRestaurantSearchOpen}
        restaurantBeveragesOpen={restaurantBeveragesOpen} setRestaurantBeveragesOpen={setRestaurantBeveragesOpen}
        restaurantDessertsOpen={restaurantDessertsOpen} setRestaurantDessertsOpen={setRestaurantDessertsOpen}
        restaurantAIOpen={restaurantAIOpen} setRestaurantAIOpen={setRestaurantAIOpen}
        restaurantBackupOpen={restaurantBackupOpen} setRestaurantBackupOpen={setRestaurantBackupOpen}
        restaurantSmartOpen={restaurantSmartOpen} setRestaurantSmartOpen={setRestaurantSmartOpen}
        restaurantRecipesOpen={restaurantRecipesOpen} setRestaurantRecipesOpen={setRestaurantRecipesOpen}
        restaurantFamilyOpen={restaurantFamilyOpen} setRestaurantFamilyOpen={setRestaurantFamilyOpen}
        restaurantShoppingOpen={restaurantShoppingOpen} setRestaurantShoppingOpen={setRestaurantShoppingOpen}
        restaurantMealPlanOpen={restaurantMealPlanOpen} setRestaurantMealPlanOpen={setRestaurantMealPlanOpen}
        barcodeOpen={barcodeOpen} setBarcodeOpen={setBarcodeOpen}
        mealPlannerOpen={mealPlannerOpen} setMealPlannerOpen={setMealPlannerOpen}
        pantryOpen={pantryOpen} setPantryOpen={setPantryOpen}
        languagePickerOpen={languagePickerOpen} setLanguagePickerOpen={setLanguagePickerOpen}
        securityOpen={securityOpen} setSecurityOpen={setSecurityOpen}
        organizationOpen={organizationOpen} setOrganizationOpen={setOrganizationOpen}
        moveToOpen={moveToOpen} setMoveToOpen={setMoveToOpen}
        pendingCopyTarget={pendingCopyTarget} setPendingCopyTarget={setPendingCopyTarget}
        batchStudioOpen={batchStudioOpen} setBatchStudioOpen={setBatchStudioOpen}
        deleteChoice={deleteChoice} setDeleteChoice={setDeleteChoice}
        pendingCategoryDelete={pendingCategoryDelete}
        setPendingCategoryDelete={setPendingCategoryDelete}
        categoryDeleteWarning={categoryDeleteWarning}
        setCategoryDeleteWarning={setCategoryDeleteWarning}
        handleCategoryWarningMove={handleCategoryWarningMove}
        handleCategoryWarningContinue={handleCategoryWarningContinue}
        recentAction={recentAction} setRecentAction={setRecentAction}
        archiveTrashOpen={archiveTrashOpen} setArchiveTrashOpen={setArchiveTrashOpen}
        quickAccessOpen={quickAccessOpen}
        backupOpen={backupOpen} setBackupOpen={setBackupOpen}
        clearStep={clearStep} setClearStep={setClearStep}
        // — handlers —
        isDark={isDark}
        hierarchyGlitchContext={hierarchyGlitchContext}
        onClearHierarchyGlitchContext={() => setHierarchyGlitchContext(null)}
        fetchData={fetchData}
        handleSaveNote={handleSaveNote}
        handleSaveInline={handleSaveInline}
        handleDeleteNote={handleDeleteNote}
        openShareModal={openShareModal}
        openCalculatorWithCallback={openCalculatorWithCallback}
        handleSaveSettings={handleSaveSettings}
        handleBackup={handleBackup}
        handleRestore={handleRestore}
        handleClearAllData={handleClearAllData}
        handleInstallPWA={handleInstallPWA}
        handleRestoreFromServer={handleRestoreFromServer}
        handleSyncPackColors={handleSyncPackColors}
        handleFixOrphanedNotes={handleFixOrphanedNotes}
        handleForceRefresh={handleForceRefresh}
        handleQuickAdd={handleQuickAdd}
        handleApplyPack={handleApplyPack}
        handleTourDismiss={handleTourDismiss}
        handleCloseQuickAccess={handleCloseQuickAccess}
        bulkMoveTo={bulkMoveTo}
        bulkCopyTo={bulkCopyTo}
        bulkDuplicateInPlace={bulkDuplicateInPlace}
        bulkTogglePin={bulkTogglePin}
        bulkSetColor={bulkSetColor}
        bulkSetAlarm={bulkSetAlarm}
        bulkClearAlarm={bulkClearAlarm}
        bulkExportPDF={bulkExportPDF}
        bulkExportMarkdown={bulkExportMarkdown}
        performArchive={performArchive}
        performTrash={performTrash}
        performClearAllData={performClearAllData}
        clearSelection={clearSelection}
        undoRecentAction={undoRecentAction}
      />

      {/* Wall Mode kiosk lightbox — auto-launched on cold start when the
          user has opted in from the Restaurants Galore dashboard. */}
      <HierarchyTrashModal
        isOpen={hierarchyTrashOpen}
        onClose={() => setHierarchyTrashOpen(false)}
        trash={savedHierarchyRenderData.trash}
        loading={savedHierarchyRenderData.loading}
        error={savedHierarchyRenderData.error}
        isDark={isDark}
        onRestore={async (selectedEntry) => {
          await savedHierarchyRenderData.restoreTrashEntry(selectedEntry);
          toast.success("Hierarchy item restored.");
        }}
        onPermanentlyDelete={async (selectedEntry) => {
          await savedHierarchyRenderData.permanentlyDeleteTrashEntry(selectedEntry);
          toast.success("Hierarchy Trash entry permanently deleted. Notes were preserved.");
        }}
        onEmptyTrash={async (expectedEntries) => {
          const result = await savedHierarchyRenderData.emptyTrash(expectedEntries);
          toast.success(`Hierarchy Trash emptied (${result.deletedEntryCount} entr${result.deletedEntryCount === 1 ? "y" : "ies"}). Notes were preserved.`);
        }}
      />

      <PhotoLightbox
        open={kioskOpen}
        images={kioskImages}
        initialIndex={0}
        startInSlideshow={true}
        onClose={() => setKioskOpen(false)}
      />

      {/* Year Wrap Story — auto-offered on new-year cold-start, also
          launchable from the Restaurants Galore dashboard. */}
      <YearlyWrapStoryModal
        open={yearWrapOpen !== null}
        onClose={() => setYearWrapOpen(null)}
        year={yearWrapOpen}
      />
    </div>
    </QuickGuideProvider>
  );
}
