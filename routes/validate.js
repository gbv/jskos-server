import express from "express"
import { Router } from "./router.js"
import { wrapAsync, returnJSON } from "./utils.js"

export default config => {
  const router = new Router(config)
  const service = router.services.validate

  router.endpoint(
    "post",
    "",
    "Validate JSKOS objects",
    express.json(),
    wrapAsync(async req => service.validate(req.body, req.query)),
    returnJSON,
  )

  return router
}
