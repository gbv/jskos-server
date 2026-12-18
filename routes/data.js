import { wrapAsync, supportDownloadFormats, returnJSON } from "./utils.js"
import { ServiceRouter } from "./service.js"

export default config => {
  const router = new ServiceRouter(config)

  router.endpoint(
    "get",
    "",
    { summary: "Get objects by URI" },
    router.authenticate(false),
    supportDownloadFormats([]),
    wrapAsync(async req => router.services.data.getData(req, router.authenticator, router.adjust)),
    returnJSON,
  )

  return router
}
