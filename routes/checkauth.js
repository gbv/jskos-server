import { Router } from "./router.js"
import { getUser } from "../utils/users.js"

export default config => {
  const router = new Router(config)

  router.endpoint(
    "get",
    "",
    { summary: "Check authorization and access rights", auth: "optional" },
    router.authenticator.checkAuth(),
    (req, res) => {
      const info = { user: getUser(req) }
      if (res.access) {
        info.access = res.access
      }
      res.json(info)
    })

  return router
}
