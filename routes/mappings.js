import express from "express"
import { wrapAsync, returnJSON } from "./utils.js"
import { ServiceRouter } from "./service.js"
import { parameterRefs } from "../utils/status.js"

export default config => {
  const router = new ServiceRouter(config)
  const service = router.services.mapping

  const { mappings, concepts, schemes } = config

  // order of routes matters:

  router.endpoint(
    "get",
    "/suggest",
    {
      summary: "Suggest notations used in mappings",
      auth: concepts?.read?.auth,
      parameters: parameterRefs("limit", "offset"),
    },
    router.authenticate(concepts?.read?.auth),
    wrapAsync(async (req) => {
      return await service.getNotationSuggestions(req.query)
    }),
    router.paginationHeaders,
    returnJSON,
  )

  router.endpoint(
    "get",
    "/voc",
    {
      summary: "List concept schemes used in mappings",
      auth: schemes?.read?.auth,
      parameters: parameterRefs("limit", "offset", "properties"),
    },
    router.authenticate(schemes?.read?.auth),
    wrapAsync(async (req) => {
      return await service.getMappingSchemes(req.query)
    }),
    router.paginationHeaders,
    router.adjust,
    returnJSON,
  )

  if (mappings.read) {
    router.endpoint(
      "get",
      "/infer",
      {
        summary: "List mappings including inferred ones",
        auth: mappings.read.auth,
        parameters: parameterRefs("limit", "offset", "properties"),
      },
      router.authenticate(mappings.read.auth),
      wrapAsync(async req => service.inferMappings(req.query)),
      router.paginationHeaders,
      router.adjust,
      returnJSON,
    )

    router.endpoint(
      "get",
      "/apply",
      { summary: "Apply mappings to a JSKOS set", auth: mappings.read.auth },
      router.authenticate(mappings.read.auth),
      wrapAsync(async req => service.applyMappings(req.query)),
      returnJSON,
    )

    router.endpoint(
      "post",
      "/apply",
      { summary: "Apply mappings to a JSKOS set", auth: mappings.read.auth },
      router.authenticate(mappings.read.auth),
      express.json(),
      wrapAsync(async req => service.applyMappings(req.query, req.body)),
      returnJSON,
      (req, res) => {
        if (res.statusCode === 201) {
          res.status(200)
        }
      },
    )
  }

  router.read("/", mappings.read, service, ["json", "ndjson", "csv", "tsv"])
  router.readOne(mappings.read, service, ["json", "ndjson", "csv", "tsv"])
  router.create("/", mappings.create, service)
  router.update("/:_id", mappings.update, service)
  router.delete("/:_id", mappings.delete, service)

  return router
}
