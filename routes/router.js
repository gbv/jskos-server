import express from "express"
import { createBodyParser } from "../utils/body-parser.js"
import { createAdjuster } from "../utils/adjust.js"
import { addPaginationHeaders } from "../utils/pagination-headers.js"
import { wrapAsync, supportDownloadFormats, returnJSON, returnJSONCreated, handleDownload, wrapDownload } from "./utils.js"
import { Authenticator } from "../utils/auth.js"

import { createServices } from "../services/index.js"
import { parameterRefs, downloadParameter } from "../utils/status.js"

export class Router {

  constructor(config, router = express.Router()) {
    this.services = createServices(config)

    this.router = router
    this.config = config
    this.spec = {} // OpenAPI Paths Object

    // middleware
    this.adjust = createAdjuster(config, this.services)
    this.paginationHeaders = addPaginationHeaders(config.baseUrl)
    this.bodyParser = createBodyParser(this.services)
    this.authenticator = new Authenticator(config)
  }

  // middleware

  authenticate(required) {
    return this.authenticator.authenticate(required)
  }

  // action methods

  read(path, config, service, formats = [], operation = {}) {
    if (config) {
      const name = service.modelName[1]
      this.about("get", path, {
        summary: `List ${name}`,
        auth: config.auth,
        parameters: [
          ...parameterRefs("limit", "offset", "properties"),
          ...(formats.length ? [downloadParameter(formats)] : []),
        ],
      }, operation)
      this.router.get(
        path,
        this.authenticate(config.auth),
        supportDownloadFormats(formats),
        wrapAsync(async req => service.queryItems(req.query)),
        wrapDownload(this.paginationHeaders, false),
        wrapDownload(this.adjust, false),
        wrapDownload(returnJSON, false),
        wrapDownload(handleDownload(name), true),
      )
    }
  }

  readOne(config, service, name, formats = []) {
    if (config) {
      const name = service.modelName[0]
      const path = "/:_id"
      this.about("get", path, { summary: `Get ${name}`, auth: config.auth, parameters: parameterRefs("properties") })
      this.router.get(
        path,
        this.authenticate(config.auth),
        supportDownloadFormats(formats),
        wrapAsync(async req => service.getItem(req.params._id)),
        wrapDownload(this.adjust, false),
        wrapDownload(returnJSON, false),
        wrapDownload(handleDownload(name.split(" ")[1]), true),
      )
    }
  }

  suggest(path, config, service, deprecated, operation = {}) {
    if (config) {
      this.about("get", path, {
        summary: `Suggest ${service.modelName[1]}`,
        deprecated,
        auth: config.auth,
        parameters: parameterRefs("limit", "offset"),
      }, operation)
      this.router.get(
        path,
        this.authenticate(config.auth),
        supportDownloadFormats([]),
        wrapAsync(async req => service.getSuggestions(req.query)),
        this.paginationHeaders,
        returnJSON,
      )
    }
  }

  search(path, config, service, deprecated, operation = {}) {
    if (config) {
      this.about("get", path, {
        summary: `Search ${service.modelName[1]}`,
        deprecated,
        auth: config.auth,
        parameters: parameterRefs("limit", "offset", "properties"),
      }, operation)
      this.router.get(
        path,
        this.authenticate(config.auth),
        supportDownloadFormats([]),
        wrapAsync(async req => service.search(req.query)),
        this.paginationHeaders,
        this.adjust,
        returnJSON,
      )
    }
  }

  create(path, config, service, operation = {}) {
    if (config) {
      this.about("post", path, {
        summary: `Create ${service.modelName[1]}`,
        auth: config.auth,
      }, operation)
      this.router.post(
        path,
        this.authenticate(config.auth),
        this.bodyParser,
        wrapAsync(async req => service.createItem({
          bodyStream: req.anystream,
          user: req.user,
          bulk: req.query?.bulk,
          scheme: req.query?.scheme,
          setApi: req.query?.setApi, // TODO: this is not documented and should not come from query
        })),
        this.adjust,
        returnJSONCreated,
      )
    }
  }

  update(path, config, service, operation = {}) {
    if (config) {
      this.about("put", path, {
        summary: `Replace ${service.modelName[0]}`,
        auth: config.auth,
      }, operation)
      this.router.put(
        path,
        this.authenticate(config.auth),
        this.bodyParser,
        wrapAsync(async req => service.updateItem({
          body: req.body,
          existing: req.existing,
          setApi: req.query?.setApi, // TODO: this is not documented and should not come from query
        })),
        this.adjust,
        returnJSON,
      )
      if (service.patch) { // TODO: implement for all services
        this.about("patch", path, {
          summary: `Update ${service.modelName[0]}`,
          auth: config.auth,
        }, operation)
        this.router.patch(
          path,
          this.authenticate(config.auth),
          this.bodyParser,
          wrapAsync(async req => service.patch({
            body: req.body,
            existing: req.existing,
          })),
          this.adjust,
          returnJSON,
        )
      }
    }
  }

  delete(path, config, service, operation = {}) {
    if (config) {
      this.about("delete", path, {
        summary: `Delete ${service.modelName[0]}`,
        auth: config.auth,
      }, operation)
      this.router.delete(
        path,
        this.authenticate(config.auth),
        this.bodyParser,
        wrapAsync(async req => service.deleteItem({
          uri: req.query.uri,
          existing: req.existing,
          setApi: req.query?.setApi, // TODO: this is not documented
        })),
        (req, res) => res.sendStatus(204),
      )
    }
  }

  // low level registering of an endpoint operation
  endpoint(method, path, operation, ...args) {
    this.about(method, path, operation)
    this.router[method](path, ...args)
  }

  /**
   * Adds documentation of an endpoint operation.
   *
   * @param {string} method HTTP method in lowercase
   * @param {string} path Express path of the endpoint
   * @param {Object|string} operation operation with `auth` flag, or its summary
   * @param {Object} [additions] fields to add to the operation, with `parameters` appended to existing ones
   */
  about(method, path, operation, { parameters = [], ...additions } = {}) {
    path = path.replace(":_id","{id}")
    if (typeof operation === "string") {
      operation = { summary: operation }
    }
    operation = { ...operation, ...additions }
    if (parameters.length) {
      operation.parameters = [...operation.parameters ?? [], ...parameters]
    }
    ;(this.spec[path] ??= {})[method] = operation
  }
}
