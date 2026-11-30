import { createRequire } from "node:module";
import { dirname } from "node:path";
import { Router } from "express";
import { openApiDocument } from "./openapi.js";

const require = createRequire(import.meta.url);
const assets = dirname(require.resolve("swagger-ui-dist/package.json"));

export const apiDocsRouter = Router();

apiDocsRouter.get("/", (_request, response) => {
  response.type("html").send(`<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Konyappi Shop API</title>
  <link rel="stylesheet" href="/api/docs/swagger-ui.css">
  <script src="/api/docs/swagger-ui-bundle.js" defer></script>
  <script src="/api/docs/swagger-init.js" defer></script>
</head>
<body>
  <div id="swagger-ui"></div>
</body>
</html>`);
});

apiDocsRouter.get("/openapi.json", (_request, response) => {
  response.json(openApiDocument);
});

apiDocsRouter.get("/swagger-init.js", (_request, response) => {
  response.type("js").send(`SwaggerUIBundle({
  url: "/api/docs/openapi.json",
  dom_id: "#swagger-ui",
  validatorUrl: null,
  docExpansion: "none"
});`);
});

for (const asset of ["swagger-ui.css", "swagger-ui-bundle.js"]) {
  apiDocsRouter.get("/" + asset, (_request, response) => {
    response.sendFile(asset, { root: assets });
  });
}
