
import React from "react";
import { BrowserRouter, Routes, Route, Link } from "react-router-dom";
import { Toaster } from "sonner";
import "./site/site.css";

import HomePage from "./site/pages/HomePage";
import AppsPage from "./site/pages/AppsPage";
import AppDetailPage from "./site/pages/AppDetailPage";
import AboutPage from "./site/pages/AboutPage";
import SupportPage from "./site/pages/SupportPage";
import PrivacyPage from "./site/pages/PrivacyPage";
import TermsPage from "./site/pages/TermsPage";
import ContactPage from "./site/pages/ContactPage";
import BlogPage from "./site/pages/BlogPage";
import BlogPostPage from "./site/pages/BlogPostPage";
import MigrationGatedNotesApp from "./MigrationGatedNotesApp";
import CommunityDashboard from "./admin/CommunityDashboard";
import ContributorWall from "./community/ContributorWall";
import RecoverLandingPage from "./community/RecoverLandingPage";
import TrophyWall from "./pages/TrophyWall";
// Isolated Weather & Calendar Dashboard module
import DashboardLayout from "./dashboard/DashboardLayout";
import Dashboard from "./dashboard/pages/Dashboard";
import WeatherDetails from "./dashboard/pages/WeatherDetails";
import SavedWeather from "./dashboard/pages/SavedWeather";
import EventsPage from "./dashboard/pages/Events";
import Traffic from "./dashboard/pages/Traffic";
import DashboardSettings from "./dashboard/pages/DashboardSettings";
import { BackGuard } from "./hooks/useBackGuard";
import GlobalFocusChip from "./components/GlobalFocusChip";
import CategoryMigrationAuditScreen from "./hierarchy/CategoryMigrationAuditScreen";

function NotFound() {
  return (
    <div style={{ padding: "6rem 2rem", textAlign: "center", background: "#FAF7F2", minHeight: "100vh", fontFamily: "'Manrope', sans-serif" }}>
      <h1 style={{ fontSize: "3rem", fontWeight: 800, color: "#1C1917", marginBottom: "1rem" }}>404</h1>
      <p style={{ color: "#57534E", marginBottom: "2rem" }}>Page not found.</p>
      <Link to="/" style={{ color: "#B34A2C", fontWeight: 600, textDecoration: "none" }}>← Back home</Link>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <BackGuard />
      <Toaster position="bottom-right" />
      <GlobalFocusChip />
      <Routes>
        {/* Notes App — default landing */}
        <Route path="/" element={<MigrationGatedNotesApp />} />
        {/* Legacy alias so existing links keep working */}
        <Route path="/apps/iron-rabbit-notes/launch" element={<MigrationGatedNotesApp />} />

        {/* Development-only category migration audit; excluded from production builds */}
        {process.env.NODE_ENV === "development" && (
          <Route
            path="/__dev/category-audit"
            element={<CategoryMigrationAuditScreen />}
          />
        )}

        {/* Community Dashboard — admin-only, gated by ADMIN_TOKEN */}
        <Route path="/admin/community" element={<CommunityDashboard />} />

        {/* Contributor Wall — public "thanks" page. Two URLs, same component. */}
        <Route path="/contributors" element={<ContributorWall />} />
        <Route path="/community/wall" element={<ContributorWall />} />
        {/* Magic-link recovery landing */}
        <Route path="/recover" element={<RecoverLandingPage />} />

        {/* Trophy Wall — every earned Freeze Streak Trophy side-by-side */}
        <Route path="/restaurants/trophies" element={<TrophyWall />} />

        {/* Weather & Calendar Dashboard (isolated module) */}
        <Route path="/dashboard" element={<DashboardLayout />}>
          <Route index element={<Dashboard />} />
          <Route path="weather" element={<WeatherDetails />} />
          <Route path="saved-weather" element={<SavedWeather />} />
          <Route path="events" element={<EventsPage />} />
          <Route path="traffic" element={<Traffic />} />
          <Route path="settings" element={<DashboardSettings />} />
        </Route>

        {/* Company Website — nested under /site (will move to ironrabbitapps.com) */}
        <Route path="/site" element={<HomePage />} />
        <Route path="/site/apps" element={<AppsPage />} />
        <Route path="/site/apps/:slug" element={<AppDetailPage />} />
        <Route path="/site/about" element={<AboutPage />} />
        <Route path="/site/support" element={<SupportPage />} />
        <Route path="/site/privacy" element={<PrivacyPage />} />
        <Route path="/site/terms" element={<TermsPage />} />
        <Route path="/site/contact" element={<ContactPage />} />
        <Route path="/site/blog" element={<BlogPage />} />
        <Route path="/site/blog/:slug" element={<BlogPostPage />} />

        {/* 404 */}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}
