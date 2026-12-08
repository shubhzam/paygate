import { configureStore } from "@reduxjs/toolkit";
import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";

import type { HealthResponse } from "@paygate/shared";

const healthApi = createApi({
  baseQuery: fetchBaseQuery({ baseUrl: "/api/", timeout: 3_000 }),
  endpoints: (build) => ({
    health: build.query<HealthResponse, void>({
      query: () => ({ url: "health", cache: "no-store" }),
    }),
  }),
});

export const { useHealthQuery } = healthApi;

export function makeStore() {
  return configureStore({
    reducer: { [healthApi.reducerPath]: healthApi.reducer },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(healthApi.middleware),
  });
}
