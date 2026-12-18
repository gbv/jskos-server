import express from "express"
import { ServiceRouter } from "./service.js"
import { wrapAsync, returnJSON } from "./utils.js"

export default config => {
  const router = new ServiceRouter(config)
  const service = router.services.validate

  router.endpoint(
    "post",
    "",
    { summary: "Validate JSKOS objects" },
    express.json(),
    wrapAsync(async req => service.validate(req.body, req.query)),
    returnJSON,
  )

  return router
}
