import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { AuthProvider } from "./auth/AuthContext";
import { AppShell } from "./components/AppShell";
import { LoginPage } from "./components/LoginPage";
import { AboutPage } from "./pages/AboutPage";
import { AccountPage } from "./pages/AccountPage";
import { AlbumCoverPage } from "./pages/AlbumCoverPage";
import { AlbumTagsPage } from "./pages/AlbumTagsPage";
import { AlbumPage } from "./pages/AlbumPage";
import { ArtistPage } from "./pages/ArtistPage";
import { ExternalArtistPage } from "./pages/ExternalArtistPage";
import { BrowsePage } from "./pages/BrowsePage";
import { HomePage } from "./pages/HomePage";
import { ManageLibraryPage } from "./pages/ManageLibraryPage";
import { PlaylistPage } from "./pages/PlaylistPage";
import { PlaylistsPage } from "./pages/PlaylistsPage";
import { SearchPage } from "./pages/SearchPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SpokenDetailsPage } from "./pages/SpokenDetailsPage";
import { SpokenPage, SpokenSeriesPage, SpokenShowPage } from "./pages/SpokenPages";

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<AppShell />}>
            <Route path="/home" element={<HomePage />} />
            <Route path="/browse" element={<BrowsePage />} />
            <Route path="/artists/:id" element={<ArtistPage />} />
            <Route path="/artists/external/:name" element={<ExternalArtistPage />} />
            <Route path="/albums/:id" element={<AlbumPage />} />
            <Route path="/albums/:id/cover" element={<AlbumCoverPage />} />
            <Route path="/albums/:id/tags" element={<AlbumTagsPage />} />
            <Route path="/manage" element={<ManageLibraryPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/playlists" element={<PlaylistsPage />} />
            <Route path="/playlists/:id" element={<PlaylistPage />} />
            <Route path="/podcasts" element={<SpokenPage kind="podcasts" />} />
            <Route path="/podcasts/:id" element={<SpokenShowPage kind="podcasts" />} />
            <Route path="/podcasts/:id/details" element={<SpokenDetailsPage kind="podcasts" />} />
            <Route path="/audiobooks" element={<SpokenPage kind="audiobooks" />} />
            <Route path="/audiobooks/series/:series" element={<SpokenSeriesPage />} />
            <Route path="/audiobooks/:id" element={<SpokenShowPage kind="audiobooks" />} />
            <Route path="/audiobooks/:id/details" element={<SpokenDetailsPage kind="audiobooks" />} />
          </Route>
          <Route path="*" element={<Navigate to="/home" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
