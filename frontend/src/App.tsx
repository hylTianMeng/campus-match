import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SessionProvider } from './context';
import { Layout, PersonalLayout } from './components/Layout';
import { ProfileGate } from './components/ProfileGate';
import { Guard, Empty } from './components/ui';
import { Discover } from './pages/Discover';
import { Home } from './pages/Home';
import { Auth } from './pages/Auth';
import { Register } from './pages/Register';
import { Forgot } from './pages/Forgot';
import {
  AdminGuard,
  BlockList,
  OwnReports,
  ReportAdmin,
  PostAdmin,
  PrivateMessageAdmin,
  GroupChatAdmin,
  ActionHistory,
} from './pages/Governance';
import { Admin } from './pages/Admin';
import { Detail } from './pages/Detail';
import { Publish } from './pages/Publish';
import { Posts, Drafts, Applications, Favorites } from './pages/Manage';
import { People, PersonPage } from './pages/People';
import { Profile } from './pages/Profile';
import { Chats } from './pages/Messages';
import { TopicManager } from './pages/TopicManager';
import { Organizers, OrganizerAdmin } from './pages/Organizers';
import { TopicPage, Zone } from './pages/Zones';
export default function App() {
  return (
    <SessionProvider>
      <HashRouter>
        <Routes>
          <Route element={<ProfileGate><Layout /></ProfileGate>}>
            <Route index element={<Home />} />
            <Route path="discover" element={<Discover />} />
            <Route path="zone/:kind" element={<Zone />} />
            <Route path="topic/:id" element={<TopicPage />} />
            <Route path="admin/organizers" element={<Guard><AdminGuard><OrganizerAdmin /></AdminGuard></Guard>} />
            <Route path="auth" element={<Auth />} />
            <Route path="register" element={<Register />} />
            <Route path="forgot" element={<Forgot />} />
            <Route
              path="admin"
              element={
                <Guard>
                  <AdminGuard>
                    <Admin />
                  </AdminGuard>
                </Guard>
              }
            />
            <Route
              path="admin/posts"
              element={
                <Guard>
                  <AdminGuard>
                    <PostAdmin />
                  </AdminGuard>
                </Guard>
              }
            />
            <Route
              path="admin/topics"
              element={
                <Guard>
                  <AdminGuard>
                    <TopicManager />
                  </AdminGuard>
                </Guard>
              }
            />
            <Route
              path="admin/reports"
              element={
                <Guard>
                  <AdminGuard>
                    <ReportAdmin />
                  </AdminGuard>
                </Guard>
              }
            />
            <Route
              path="admin/messages"
              element={
                <Guard>
                  <AdminGuard>
                    <PrivateMessageAdmin />
                  </AdminGuard>
                </Guard>
              }
            />
            <Route
              path="admin/chats"
              element={
                <Guard>
                  <AdminGuard>
                    <GroupChatAdmin />
                  </AdminGuard>
                </Guard>
              }
            />
            <Route
              path="admin/audits"
              element={
                <Guard>
                  <AdminGuard>
                    <ActionHistory access />
                  </AdminGuard>
                </Guard>
              }
            />
            <Route
              path="admin/history"
              element={
                <Guard>
                  <AdminGuard>
                    <ActionHistory />
                  </AdminGuard>
                </Guard>
              }
            />
            <Route path="detail/:id" element={<Detail />} />
            <Route
              path="publish"
              element={
                <Guard>
                  <Publish />
                </Guard>
              }
            />
            <Route
              path="edit/:id"
              element={
                <Guard>
                  <Publish />
                </Guard>
              }
            />
            <Route
              path="drafts"
              element={
                <Guard>
                  <Drafts />
                </Guard>
              }
            />
            <Route
              path="people"
              element={
                <Guard>
                  <People />
                </Guard>
              }
            />
            <Route
              path="person/:id"
              element={
                <Guard>
                  <PersonPage />
                </Guard>
              }
            />
            <Route
              path="chats"
              element={
                <Guard>
                  <Chats />
                </Guard>
              }
            />
            <Route
              path="notices"
              element={
                <Guard>
                  <Navigate to="/chats?view=notices" replace />
                </Guard>
              }
            />
            <Route
              element={
                <Guard>
                  <PersonalLayout />
                </Guard>
              }
            >
              <Route path="blocks" element={<BlockList />} />
              <Route path="reports" element={<OwnReports />} />
              <Route path="profile" element={<Profile key="profile" />} />
              <Route path="organizer" element={<Organizers />} />
              <Route path="settings" element={<Profile settings key="settings" />} />
              <Route path="posts" element={<Posts />} />
              <Route path="posts/:id/applications" element={<Applications />} />
              <Route path="applications" element={<Applications />} />
              <Route path="teams" element={<Applications team />} />
              <Route path="favorites" element={<Favorites />} />
            </Route>
            <Route path="*" element={<Empty title="页面不存在" />} />
          </Route>
        </Routes>
      </HashRouter>
    </SessionProvider>
  );
}
