import { wrapAsync, wrapDownload, supportDownloadFormats, returnJSON, handleDownload } from "./utils.js"
import { MalformedRequestError } from "../errors/index.js"
import { Router } from "./router.js"
import { parameterRefs, downloadParameter } from "../utils/status.js"

export default config => {
  const router = new Router(config)
  const service = router.services.scheme
  const { schemes, concepts } = config

  router.read("/", schemes.read, service)
  router.create("/", schemes.create, service)
  router.update("/", schemes.update, service)
  router.delete("/", schemes.delete, service)

  router.suggest("/suggest", schemes.read, service)
  router.search("/search", schemes.read, service)

  if (concepts) {
    const conceptService = router.services.concept

    router.endpoint(
      "get",
      "/top",
      {
        summary: "List top concepts of a concept scheme",
        auth: concepts.read.auth,
        parameters: parameterRefs("limit", "offset", "properties"),
      },
      router.authenticate(concepts.read.auth),
      supportDownloadFormats([]),
      wrapAsync(async (req) => {
        return await conceptService.getTop(req.query)
      }),
      router.paginationHeaders,
      router.adjust,
      returnJSON,
    )

    router.endpoint(
      "get",
      "/concepts",
      {
        summary: "List concepts of a concept scheme",
        auth: concepts.read.auth,
        parameters: [
          ...parameterRefs("limit", "offset", "properties"),
          downloadParameter(["json", "ndjson"]),
        ],
      },
      router.authenticate(concepts.read.auth),
      supportDownloadFormats(["json", "ndjson"]),
      wrapAsync(async (req) => {
        if (!req.query.uri) {
          throw new MalformedRequestError("Parameter `uri` (URI of a vocabulary) is required for endpoint /voc/concepts")
        }
        const query = { ...req.query, voc: req.query.uri }
        delete query.uri
        return await conceptService.queryItems(query)
      }),
      wrapDownload(router.paginationHeaders, false),
      wrapDownload(router.adjust, false),
      wrapDownload(returnJSON, false),
      wrapDownload(handleDownload("concepts"), true),
    )

    if (concepts.delete) {
      router.endpoint(
        "delete",
        "/concepts",
        { summary: "Delete all concepts of a concept scheme", auth: concepts.delete.auth },
        router.authenticate(concepts.delete.auth),
        router.bodyParser,
        wrapAsync(async (req) => {
          return await conceptService.deleteConceptsFromScheme({
            scheme: req.existing,
            setApi: req.query.setApi,
          })
        }),
        (req, res) => res.sendStatus(204),
      )
    }
  }

  return router
}
