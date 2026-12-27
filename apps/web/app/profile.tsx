import { useState, useEffect } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  MapPin,
  SlidersHorizontal,
  ShieldCheck,
  LoaderCircle,
} from "lucide-react";
import { centres } from "../../../packages/contracts";
import {
  api,
  problem,
  Brand,
  Dialog,
  allergenNames,
  diets,
  type Account,
} from "./common";
import { Feast } from "./art";

function Password({
  login = true,
  token = false,
}: {
  login?: boolean;
  token?: boolean;
}) {
  const [seen, setSeen] = useState(false);
  return (
    <label>
      {token ? "Current password" : "Password"}
      <span className="password">
        <input
          name="password"
          type={seen ? "text" : "password"}
          required
          autoComplete={login ? "current-password" : "new-password"}
          minLength={10}
          placeholder={login ? "Your password" : "At least 10 characters"}
        />
        <button
          aria-label={seen ? "Hide characters" : "Show characters"}
          className="quiet icon"
          type="button"
          onClick={() => setSeen(!seen)}
        >
          {seen ? <EyeOff /> : <Eye />}
        </button>
      </span>
    </label>
  );
}
const spiceLabels = [
  "No spice",
  "Very mild",
  "Mild",
  "Medium",
  "Hot",
  "Any level",
];
function SpiceLimit({ initial }: { initial: number }) {
  const [level, setLevel] = useState(initial);
  return (
    <div className="spice-limit">
      <label className="row">
        Maximum spice level
        <span aria-hidden="true">{spiceLabels[level]}</span>
        <select
          name="spice_limit"
          value={level}
          onChange={(e) => setLevel(Number(e.target.value))}
        >
          {spiceLabels.map((label, i) => (
            <option key={label} value={i}>
              {i} · {label}
            </option>
          ))}
        </select>
      </label>
      <div className="segments">
        {spiceLabels.map((label, i) => (
          <button
            key={label}
            type="button"
            tabIndex={-1}
            title={label}
            aria-label={i + " · " + label}
            aria-pressed={i === level}
            onClick={() => setLevel(i)}
          >
            {i}
          </button>
        ))}
      </div>
    </div>
  );
}
function Fields({
  profile: p,
  busy,
  automaticLocation,
}: {
  profile?: Account;
  busy?: boolean;
  automaticLocation?: boolean;
}) {
  const [city, setCity] = useState(p?.city ?? "Bengaluru");
  const [lat, lng] = centres[city];
  const editablePin = p?.location_source === "pin";
  const [dietValue, setDietValue] = useState(p?.diet ?? "veg");
  const citySelect = (
    <label>
      City
      <select
        name="city"
        value={city}
        onChange={(e) => setCity(e.target.value as Account["city"])}
      >
        {Object.keys(centres).map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
    </label>
  );
  const diet = (
    <label>
      Diet
      <select
        name="diet"
        value={dietValue}
        onChange={(e) => setDietValue(e.target.value as Account["diet"])}
      >
        {Object.entries(diets).map(([k, v]) => (
          <option value={k} key={k}>
            {v}
          </option>
        ))}
      </select>
    </label>
  );
  const budget = (
    <label>
      Budget (₹)
      <input
        type="number"
        name="budget"
        min="1"
        max="100000"
        required
        defaultValue={p?.budget ?? 500}
      />
      {p?.budget === 100000 && (
        <small>No personal cap · App maximum ₹1,00,000</small>
      )}
    </label>
  );
  const food = (
    <>
      <div className="pair">
        {diet}
        {budget}
      </div>
      {dietValue === "vegan" && (
        <p className="warning" role="status">
          Only verified vegan dishes qualify. The current catalogue has no
          verified vegan dishes.
        </p>
      )}
      {p && (
        <>
          <SpiceLimit initial={p.spice_limit ?? 5} />
          <label>
            Chatbot tone
            <select name="tone" defaultValue={p.tone ?? "friendly"}>
              <option value="concise">Concise</option>
              <option value="friendly">Friendly</option>
              <option value="foodie">Foodie</option>
            </select>
          </label>
        </>
      )}
      <fieldset>
        <legend>
          Allergens to avoid <span>· Optional</span>
        </legend>
        <div className="chips">
          {Object.entries(allergenNames).map(([k, label]) => (
            <label key={k}>
              <input
                type="checkbox"
                name="allergens"
                value={k}
                defaultChecked={p?.allergens.includes(k)}
              />
              <span>
                <Check />
                {label}
              </span>
            </label>
          ))}
        </div>
        {p && (
          <small>
            Only listed ingredients are checked. Cross-contact information is
            unavailable.
          </small>
        )}
      </fieldset>
      <label className="inline">
        <input
          type="checkbox"
          name="remember_usual"
          defaultChecked={p?.remember_usual}
        />
        Remember my usual from past deliveries
      </label>
    </>
  );
  const location = (
    <>
      <div className={editablePin ? "address" : undefined}>
        {editablePin && citySelect}
        <label>
          Delivery address
          <input
            name="address"
            required
            autoComplete="street-address"
            placeholder="Street and neighbourhood"
            minLength={5}
            maxLength={300}
            defaultValue={p?.address}
          />
        </label>
      </div>
      {editablePin && (
        <details className="pin">
          <summary>
            <MapPin /> Delivery pin{" "}
            <span>· {city === p?.city ? "Saved location" : "City centre"}</span>
            <ChevronDown />
          </summary>
          <div className="pair" key={city}>
            <label>
              Latitude
              <input
                type="number"
                step="any"
                name="lat"
                required
                defaultValue={p?.city === city ? p.lat : lat}
              />
            </label>
            <label>
              Longitude
              <input
                type="number"
                step="any"
                name="lng"
                required
                defaultValue={p?.city === city ? p.lng : lng}
              />
            </label>
          </div>
          <small>
            Stay within 50 km of the city centre. Your pin determines delivery
            time.
          </small>
        </details>
      )}
    </>
  );
  return p ? (
    <>
      <section className="box stack dietary">
        <h2>
          <SlidersHorizontal />
          Dietary &amp; ordering preferences
        </h2>
        {food}
        <button className="primary wide" disabled={busy}>
          Save preferences
        </button>
      </section>
      <section className="box stack">
        <h2>
          <MapPin />
          {editablePin ? "Location & delivery pin" : "Delivery address"}
        </h2>
        {location}
      </section>
    </>
  ) : (
    <>
      {!automaticLocation && location}
      {food}
    </>
  );
}
type Token = { id: string; expires_at: string };
function Endpoint() {
  const [copied, setCopied] = useState(false);
  const [help, setHelp] = useState(false);
  const endpoint = location.origin + "/mcp";
  return (
    <div>
      <div className="endpoint">
        <input
          aria-label="MCP endpoint"
          value={endpoint}
          readOnly
          onFocus={(e) => e.target.select()}
        />
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(endpoint);
              setCopied(true);
              setHelp(false);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              setHelp(true);
            }
          }}
        >
          {copied ? <Check /> : <Copy />}
          <span aria-live="polite">{copied ? "Copied" : "Copy endpoint"}</span>
        </button>
      </div>
      {help && (
        <small role="status">Select the endpoint and copy it manually.</small>
      )}
    </div>
  );
}
function AccessTokens() {
  const [tokens, setTokens] = useState<Token[]>([]),
    [issued, setIssued] = useState(""),
    [copy, setCopy] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [revoke, setRevoke] = useState<Token>();
  useEffect(() => {
    const controller = new AbortController();
    api<Token[]>("auth/tokens", undefined, "GET", controller.signal)
      .then(setTokens)
      .catch((e) => {
        if (!controller.signal.aborted) setError(problem(e));
      });
    return () => controller.abort();
  }, []);
  async function update(password?: string) {
    if (busy) return;
    setBusy(true);
    setIssued("");
    setCopy(false);
    setError("");
    try {
      if (password) {
        const t = await api<Token & { token: string }>("auth/tokens", {
          password,
        });
        setIssued(t.token);
        setTokens((old) => [...old, { id: t.id, expires_at: t.expires_at }]);
      } else if (revoke) {
        await api("auth/tokens/" + revoke.id, undefined, "DELETE");
        setTokens((old) => old.filter((t) => t.id !== revoke.id));
      }
    } catch (e) {
      setError(problem(e));
    } finally {
      setRevoke(undefined);
      setBusy(false);
    }
  }
  return (
    <section className="box stack connections">
      <h2>
        <KeyRound />
        MCP &amp; assistant connections
      </h2>
      <p>
        Connect a trusted assistant using Streamable HTTP. Personal tokens grant
        access to your cart and simulated orders.
      </p>
      <Endpoint />
      <form
        className="token-form"
        onSubmit={(e) => {
          e.preventDefault();
          void update(String(new FormData(e.currentTarget).get("password")));
          e.currentTarget.reset();
        }}
      >
        <Password token />
        <button className="primary" disabled={busy}>
          Create token
        </button>
      </form>
      {issued && (
        <div className="box stack token-reveal">
          <label>
            Copy now. This token is shown once.
            <input
              value={issued}
              readOnly
              autoComplete="off"
              spellCheck={false}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(issued);
                setCopy(true);
              } catch {
                setError(
                  "Clipboard access is blocked. Select the token and copy it manually.",
                );
              }
            }}
          >
            {copy ? <Check /> : <Copy />}
            <span aria-live="polite">{copy ? "Copied" : "Copy token"}</span>
          </button>
        </div>
      )}
      {tokens.map((t) => (
        <div className="row token-row" key={t.id}>
          <span>
            Token · {t.id.slice(0, 8)}
            <small>
              Expires {new Date(t.expires_at).toLocaleDateString("en-IN")}
            </small>
          </span>
          <button
            className="danger"
            disabled={busy}
            onClick={() => setRevoke(t)}
          >
            Revoke
          </button>
        </div>
      ))}
      {revoke && (
        <Dialog title="Revoke token?" close={() => setRevoke(undefined)}>
          <h2>Revoke token?</h2>
          <p>
            Assistants using token {revoke.id.slice(0, 8)} will lose access
            immediately.
          </p>
          <div className="actions">
            <button onClick={() => setRevoke(undefined)}>Keep token</button>
            <button
              disabled={busy}
              className="danger"
              onClick={() => void update()}
            >
              Revoke token
            </button>
          </div>
        </Dialog>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
type Save = (data: FormData, login: boolean) => void;
export function Welcome({
  automaticLocation,
  busy,
  error,
  save,
  reset,
}: {
  automaticLocation: boolean;
  busy: boolean;
  error: string;
  save: Save;
  reset: () => void;
}) {
  const [login, setLogin] = useState(false);
  return (
    <main className="welcome">
      <section className="hero">
        <Brand />
        <div className="hero-content">
          <h1>
            What are you
            <br />
            craving <em>today?</em>
          </h1>
          <p>
            Tell Genie your tastes, time and budget.
            <br />
            Find your next meal in a chat.
          </p>
        </div>
        <Feast />
        <div className="hero-foot">
          <ShieldCheck />
          Simulated orders only <i /> 6 cities <i /> 120 restaurants
        </div>
      </section>
      <section className="auth">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save(new FormData(e.currentTarget), login);
          }}
          className="stack"
        >
          <div>
            <h2>{login ? "Welcome back" : "Create your account"}</h2>
            <p>
              {login
                ? "Log in to pick up where you left off."
                : "Set your preferences so Genie can find food that fits."}
            </p>
          </div>
          <label>
            Email
            <input
              type="email"
              name="email"
              autoComplete="email"
              required
              placeholder="you@example.com"
            />
          </label>
          <Password login={login} />
          {!login && <Fields automaticLocation={automaticLocation} />}
          {error && <p role="alert">{error}</p>}
          <button className="primary large" disabled={busy}>
            {busy ? (
              <>
                <LoaderCircle className="spin" />
                Please wait…
              </>
            ) : (
              <>
                {login ? "Log in" : "Create account"}
                <ArrowRight />
              </>
            )}
          </button>
          <button
            className="switch quiet"
            type="button"
            disabled={busy}
            onClick={() => {
              reset();
              setLogin(!login);
            }}
          >
            {login ? "New here? " : "Have an account? "}
            <strong>{login ? "Create an account" : "Log in"}</strong>
          </button>
        </form>
      </section>
    </main>
  );
}
export function Settings({
  busy,
  profile,
  save,
}: {
  busy: boolean;
  profile: Account;
  save: Save;
}) {
  return (
    <div className="settings stack">
      <h1>Settings</h1>
      <form
        className="preferences-form"
        onSubmit={(e) => {
          e.preventDefault();
          save(new FormData(e.currentTarget), false);
        }}
      >
        <Fields profile={profile} key={profile.version} busy={busy} />
      </form>
      <AccessTokens />
    </div>
  );
}
