import { wrapAsync, wrapDownload, supportDownloadFormats, returnJSON, handleDownload } from "./utils.js"
import { MalformedRequestError } from "../errors/index.js"
import { ServiceRouter } from "./service.js"
import { parameterRefs, downloadParameter, queryParameter } from "../utils/status.js"
import { commonFields } from "../services/abstract.js"

const jskosFormat = "[JSKOS format](https://gbv.github.io/jskos/)"

const schemeUriParameter = (description, options) => queryParameter("uri", description, options)

const fieldFilterParameters = Object.entries(commonFields).map(([name, field]) =>
  queryParameter(name, `Filter by \`${field}\`, multiple values separated by \`|\``),
)

const schemeBody = schema => ({
  required: true,
  description: `Concept scheme in ${jskosFormat}`,
  content: { "application/json": { schema } },
})

export default config => {
  const router = new ServiceRouter(config)
  const service = router.services.scheme
  const { schemes, concepts } = config

  router.read("/", schemes.read, service, [], {
    parameters: [
      schemeUriParameter("URIs or identifiers of concept schemes, separated by `|`"),
      queryParameter("languages", "Filter by language codes, separated by `,`"),
      ...fieldFilterParameters,
      queryParameter("sort", "Property to sort by", {
        schema: { type: "string", enum: ["label", "notation", "created", "modified", "counter"] },
      }),
      queryParameter("order", "Sort order", {
        schema: { type: "string", enum: ["asc", "desc"], default: "asc" },
      }),
    ],
  })
  router.create("/", schemes.create, service, {
    parameters: [
      queryParameter("bulk", "Ignore errors of individual concept schemes, override existing ones, and only return their URIs", {
        schema: { type: "boolean" },
      }),
    ],
    requestBody: {
      ...schemeBody({ oneOf: [{ type: "object" }, { type: "array", items: { type: "object" } }] }),
      description: `Concept scheme or array of concept schemes in ${jskosFormat}`,
    },
  })
  router.update("/", schemes.update, service, {
    requestBody: schemeBody({ type: "object", required: ["uri"] }),
  })
  router.delete("/", schemes.delete, service, {
    parameters: [schemeUriParameter("URI of the concept scheme", { required: true })],
  })

  const searchParameter = queryParameter("search", "Keyword or notation (prefix) to search for")
  router.suggest("/suggest", schemes.read, service, false, {
    parameters: [
      searchParameter,
      queryParameter("language", "Comma-separated priority list of languages for labels in results"),
      queryParameter("format", "Format of the suggestions", {
        schema: { type: "string", enum: ["opensearch", "jskos"], default: "opensearch" },
      }),
    ],
  })
  router.search("/search", schemes.read, service, false, {
    parameters: [searchParameter],
  })

  if (concepts) {
    const conceptService = router.services.concept

    router.endpoint(
      "get",
      "/top",
      {
        summary: "List top concepts of a concept scheme",
        auth: concepts.read.auth,
        parameters: [
          schemeUriParameter("URI, identifier, or notation of the concept scheme. If not given, top concepts of all concept schemes are returned."),
          ...parameterRefs("limit", "offset", "properties"),
        ],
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
          schemeUriParameter("URI, identifier, or notation of the concept scheme", { required: true }),
          queryParameter("notation", "Notations of concepts, separated by `|`"),
          queryParameter("near", "Filter by distance to a location, given as `latitude,longitude`", { example: "52.37,9.73" }),
          queryParameter("distance", "Radius in kilometers for `near`", {
            schema: { type: "number", exclusiveMinimum: 0, default: 1 },
          }),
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
        {
          summary: "Delete all concepts of a concept scheme",
          auth: concepts.delete.auth,
          parameters: [schemeUriParameter("URI of the concept scheme", { required: true })],
        },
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
