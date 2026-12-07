import config from "./config/index.js"
import { createServer } from "./src/server.js"
import portfinder from "portfinder"

config.log(`Running in ${config.env} mode.`)

if (!config.baseUrl) {
  config.warn("Warning: If you're using jskos-server behind a reverse proxy, it is necessary to add `baseUrl` to the configuration file!")
}

const app = await createServer(config)

if (config.env == "test") {
  portfinder.basePort = config.port
  // TODO: update config.baseUrl
  config.port = await portfinder.getPortPromise()
}

app.listen(config.port, () => {
  config.log(`Now listening on port ${config.port}`)
})

export { app }
