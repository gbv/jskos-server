import { wrapAsync, supportDownloadFormats, returnJSON } from "./utils.js"
import { ServiceRouter } from "./service.js"
import { parameterRefs } from "../utils/status.js"

export default config => {
  const router = new ServiceRouter(config)
  const { concepts } = config

  if (concepts) {
    const service = router.services.concept

    router.read("/concepts", concepts.read, service, ["json", "ndjson"])
    router.create("/concepts", concepts.create, service)
    router.update("/concepts", concepts.update, service)
    router.delete("/concepts", concepts.delete, service)

    if (concepts.read) {
    // Add these routes both with and without the /concepts prefix.
    // TODO for 3.0: The routes without should be deprecated in the next major release.
    // Maybe add redirects
    // See also: https://github.com/gbv/jskos-server/issues/193#issuecomment-1508038432

      for (const prefix of ["", "/concepts"]) {
        const deprecated = prefix === ""

        router.endpoint(
          "get",
          `${prefix}/narrower`,
          {
            summary: "List narrower concepts of a concept",
            deprecated,
            auth: concepts.read.auth,
            parameters: parameterRefs("limit", "offset", "properties"),
          },
          router.authenticate(concepts.read.auth),
          supportDownloadFormats([]),
          wrapAsync(async req => service.getNarrower(req.query)),
          router.paginationHeaders,
          router.adjust,
          returnJSON,
        )

        router.endpoint(
          "get",
          `${prefix}/ancestors`,
          {
            summary: "List ancestors of a concept",
            deprecated,
            auth: concepts.read.auth,
            parameters: parameterRefs("limit", "offset", "properties"),
          },
          router.authenticate(concepts.read.auth),
          supportDownloadFormats([]),
          wrapAsync(async req => service.getAncestors(req.query)),
          router.paginationHeaders,
          router.adjust,
          returnJSON,
        )

        router.suggest(`${prefix}/suggest`, concepts.read, service, deprecated)
        router.search(`${prefix}/search`, concepts.read, service, deprecated)
      }
    }
  }

  return router
}
