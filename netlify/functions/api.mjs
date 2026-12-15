import { getStore } from "@netlify/blobs";
import { createApi } from "../../server/app.mjs";
import { BlobRepository, STORE_NAME } from "../../server/repository.mjs";

let handler;

export default async function api(request, context) {
  if (!handler) {
    const store = getStore({ name: STORE_NAME, consistency: "strong" });
    handler = createApi({ repository: new BlobRepository(store) });
  }
  return handler(request, context);
}

export const config = {
  path: "/api/*",
};

