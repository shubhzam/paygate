export type DependencyStatus = "up" | "down";

export type HealthResponse = {
  status: "healthy" | "degraded";
  checks: {
    postgres: DependencyStatus;
    redis: DependencyStatus;
  };
};

export function isHealthResponse(value: unknown): value is HealthResponse {
  if (!value || typeof value !== "object" || !("status" in value) || !("checks" in value)) {
    return false;
  }

  const { status, checks } = value;
  if (!checks || typeof checks !== "object" || !("postgres" in checks) || !("redis" in checks)) {
    return false;
  }

  if (!isDependencyStatus(checks.postgres) || !isDependencyStatus(checks.redis)) {
    return false;
  }

  const bothUp = checks.postgres === "up" && checks.redis === "up";
  return status === (bothUp ? "healthy" : "degraded");
}

function isDependencyStatus(value: unknown): value is DependencyStatus {
  return value === "up" || value === "down";
}
