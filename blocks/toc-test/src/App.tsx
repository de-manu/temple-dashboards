export function App() {
  const built = (import.meta as any).env?.VITE_BUILD_TIME ?? "unknown"
  return (
    <div style={{ padding: 16, borderRadius: 12, border: "1px solid var(--border-primary)", color: "var(--content-primary)", background: "var(--bg-base)", fontFamily: "inherit" }}>
      <div style={{ fontSize: 16, fontWeight: 700 }}>Temple dashboards: connection works</div>
      <div style={{ fontSize: 13, marginTop: 6 }}>This block was built and published automatically from GitHub.</div>
      <div style={{ fontSize: 12, marginTop: 6, opacity: 0.7 }}>Build: {built}</div>
    </div>
  )
}
