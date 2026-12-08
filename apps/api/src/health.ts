import type { DependencyStatus, HealthResponse } from "@paygate/shared";

type Probe = () => Promise<boolean>;

export function createHealthChecker(postgresProbe: Probe, redisProbe: Probe, budgetMs = 1_000) {
  let inFlight: Promise<HealthResponse> | undefined;

  return function checkHealth(): Promise<HealthResponse> {
    if (inFlight) {
      return inFlight;
    }

    const postgres = runProbe(postgresProbe);
    const redis = runProbe(redisProbe);

    // Keep sharing this attempt until the underlying operations settle.
    // A response deadline may expire while a driver is still finishing.
    inFlight = Promise.all([
      withinBudget(postgres, budgetMs),
      withinBudget(redis, budgetMs),
    ]).then(([postgres, redis]) => ({
      status: postgres === "up" && redis === "up" ? "healthy" : "degraded",
      checks: { postgres, redis },
    }));

    void Promise.all([postgres, redis]).then(() => {
      inFlight = undefined;
    });

    return inFlight;
  };
}

async function runProbe(probe: Probe): Promise<DependencyStatus> {
  try {
    return (await probe()) ? "up" : "down";
  } catch {
    return "down";
  }
}

function withinBudget(probe: Promise<DependencyStatus>, budgetMs: number): Promise<DependencyStatus> {
  return new Promise((resolve) => {
    const deadline = setTimeout(() => resolve("down"), budgetMs);
    void probe.then((status) => {
      clearTimeout(deadline);
      resolve(status);
    });
  });
}
