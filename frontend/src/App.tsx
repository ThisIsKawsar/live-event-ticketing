import { Notice, PageTitle } from "./components/common";
import { linkTo, navigate, usePath } from "./lib/router";
import { setSession, useSession } from "./lib/session";
import { BookingScreen, BookingsScreen } from "./screens/Bookings";
import { CheckoutScreen } from "./screens/Checkout";
import { DashboardScreen } from "./screens/Dashboard";
import { EventsScreen } from "./screens/Events";
import { SeatMapScreen } from "./screens/SeatMap";
import { SignIn } from "./screens/SignIn";

function Screen({ path }: { path: string }) {
  const session = useSession();
  const [name, id] = path.split("/").filter(Boolean);
  const number = Number(id);

  if (!name) return <EventsScreen />;
  if (name === "events" && number) return <SeatMapScreen key={number} eventId={number} />;
  if (name === "sign-in") return <SignIn next="/" />;

  const customerPage = (name === "checkout" && number) || name === "bookings";
  if (customerPage || name === "organizer") {
    if (!session) return <SignIn next={path} />;
    const role = customerPage ? "customer" : "organizer";
    if (session.role !== role) {
      return (
        <>
          <PageTitle>Wrong account</PageTitle>
          <Notice
            tone="warning"
            title={`This page needs ${role === "customer" ? "a customer" : "an organizer"} account`}
            actions={
              <button className="button" onClick={() => setSession(null)}>
                Switch account
              </button>
            }
          >
            You are signed in as {session.username}.
          </Notice>
        </>
      );
    }
    if (name === "checkout") return <CheckoutScreen key={number} holdId={number} />;
    if (name === "organizer") return <DashboardScreen />;
    return number ? <BookingScreen key={number} bookingId={number} /> : <BookingsScreen />;
  }

  return (
    <>
      <PageTitle>Page not found</PageTitle>
      <p>
        <a {...linkTo("/")}>See all events</a>
      </p>
    </>
  );
}

export function App() {
  const path = usePath();
  const session = useSession();
  const current = (prefix: string) => (path.startsWith(prefix) ? "page" : undefined);

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <nav aria-label="Main">
          <a {...linkTo("/")} aria-current={path === "/" ? "page" : undefined}>
            Events
          </a>
          {session?.role === "customer" && (
            <a {...linkTo("/bookings")} aria-current={current("/bookings")}>
              My bookings
            </a>
          )}
          {session?.role === "organizer" && (
            <a {...linkTo("/organizer")} aria-current={current("/organizer")}>
              Dashboard
            </a>
          )}
        </nav>
        {session ? (
          <div className="account">
            <span>{session.username}</span>
            <button
              onClick={() => {
                setSession(null);
                navigate("/");
              }}
            >
              Sign out
            </button>
          </div>
        ) : (
          <a {...linkTo("/sign-in")}>Sign in</a>
        )}
      </header>
      <main id="main" tabIndex={-1}>
        <Screen path={path} />
      </main>
    </>
  );
}
