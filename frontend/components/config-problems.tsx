/** Shown instead of the app when the public environment is missing or invalid. */
export function ConfigProblems({ problems }: { problems: string[] }) {
  return (
    <main className="mx-auto max-w-2xl px-6 py-20">
      <h1 className="font-expanded text-title font-semibold">Ghost Yield needs configuration</h1>
      <p className="mt-3 text-graphite">
        The app reads its chain endpoints and contract addresses from <code className="font-mono text-sm">frontend/.env.local</code>.
        Fix the values below, then restart <code className="font-mono text-sm">npm run dev</code>.
      </p>
      <ul className="mt-6 space-y-2 border-l-2 border-critical pl-4" role="alert">
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
      <p className="mt-6 text-sm text-graphite">
        For the local rollup, <code className="font-mono">scripts/deploy-local.sh</code> deploys the contracts and writes every value.
      </p>
    </main>
  );
}
