import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { ToastProvider } from './contexts/ToastContext';
import ProtectedRoute from './components/ProtectedRoute';
import AppLayout from './components/AppLayout';
import Login from './pages/Login';
import Overview from './pages/Overview';
import Leads from './pages/Leads';
import LeadDetail from './pages/LeadDetail';
import Research from './pages/Research';
import Qualification from './pages/Qualification';
import Campaigns from './pages/Campaigns';
import Approvals from './pages/Approvals';
import FollowUps from './pages/FollowUps';
import Inbox from './pages/Inbox';
import Analytics from './pages/Analytics';
import Automation from './pages/Automation';
import Integrations from './pages/Integrations';
import SettingsPage from './pages/Settings';

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute>
      <AppLayout>{children}</AppLayout>
    </ProtectedRoute>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/" element={<Shell><Overview /></Shell>} />
            <Route path="/leads" element={<Shell><Leads /></Shell>} />
            <Route path="/leads/:id" element={<Shell><LeadDetail /></Shell>} />
            <Route path="/research" element={<Shell><Research /></Shell>} />
            <Route path="/qualification" element={<Shell><Qualification /></Shell>} />
            <Route path="/campaigns" element={<Shell><Campaigns /></Shell>} />
            <Route path="/approvals" element={<Shell><Approvals /></Shell>} />
            <Route path="/follow-ups" element={<Shell><FollowUps /></Shell>} />
            <Route path="/inbox" element={<Shell><Inbox /></Shell>} />
            <Route path="/analytics" element={<Shell><Analytics /></Shell>} />
            <Route path="/automation" element={<Shell><Automation /></Shell>} />
            <Route path="/integrations" element={<Shell><Integrations /></Shell>} />
            <Route path="/settings" element={<Shell><SettingsPage /></Shell>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}