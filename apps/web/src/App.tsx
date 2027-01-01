import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { authClient } from "./lib/auth";
import { AuthPage } from "./pages/Auth";
import { ErrorBoundary } from "./pages/ErrorBoundary";
import { ShellPage } from "./pages/Shell";
import { WelcomePage } from "./pages/Welcome";

const BuzzPage = lazy(() =>
  import("./pages/Buzz").then((module) => ({ default: module.BuzzPage })),
);
const LoungePage = lazy(() =>
  import("./pages/Lounge").then((module) => ({ default: module.LoungePage })),
);
const GroupChatPage = lazy(() =>
  import("./pages/GroupChat").then((module) => ({ default: module.GroupChatPage })),
);
const OnboardingPage = lazy(() =>
  import("./pages/Onboarding").then((module) => ({ default: module.OnboardingPage })),
);

export function App() {
  const session = authClient.useSession();
  if (session.isPending) {
    return <Loading />;
  }
  const user = session.data?.user;
  return (
    <ErrorBoundary>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={user ? <Navigate to="/app" replace /> : <WelcomePage />} />
          <Route
            path="/sign-in"
            element={user ? <Navigate to="/app" replace /> : <AuthPage mode="in" />}
          />
          <Route
            path="/sign-up"
            element={user ? <Navigate to="/onboarding" replace /> : <AuthPage mode="up" />}
          />
          <Route
            path="/onboarding"
            element={user ? <OnboardingPage /> : <Navigate to="/sign-in" replace />}
          />
          <Route
            path="/groups/:groupChatId"
            element={user ? <GroupChatPage /> : <Navigate to="/sign-in" replace />}
          />
          <Route path="/buzz" element={user ? <BuzzPage /> : <Navigate to="/sign-in" replace />} />
          <Route
            path="/lounge"
            element={user ? <LoungePage /> : <Navigate to="/sign-in" replace />}
          />
          <Route path="/app" element={user ? <ShellPage /> : <Navigate to="/sign-in" replace />} />
          <Route
            path="/app/:botId"
            element={user ? <ShellPage /> : <Navigate to="/sign-in" replace />}
          />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}

function Loading() {
  return (
    <div role="status" className="grid h-full place-items-center bg-[#050506] text-[#8A8A90]">
      Loading…
    </div>
  );
}
