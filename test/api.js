import chai from "./chai.js"

import { app } from "../server.js"
import assert from "node:assert"
import { exec as cpexec } from "node:child_process"
import { promisify } from "node:util"
import _ from "lodash"
import { assertMongoDB, dropDatabaseBeforeAndAfter, setupInMemoryMongo, createCollectionsAndIndexes, teardownInMemoryMongo } from "./test-utils.js"
import { isValidUuid } from "../utils/uuid.js"
import config from "../config/index.js"

// Prepare jwt
import jwt from "jsonwebtoken"

import { validateStatus } from "../config/setup.js"
import { commonFields } from "../services/abstract.js"
import { Validator } from "@seriousme/openapi-schema-validator"

const user = {
  uri: "http://test.user",
  name: "Test User",
  identities: {
    test: {},
  },
}
const token = jwt.sign({ user }, "test")

const userWithModerating = {
  uri: "http://test-moderating.user",
  name: "Test User",
  identities: {
    test: {},
  },
}
const tokenWithModerating = jwt.sign({ user: userWithModerating }, "test")

const userInGroup = {
  uri: "http://in-group.user",
  identities: {
    test: {},
  },
}
const tokenWithGroup = jwt.sign({ user: userInGroup }, "test")

// Hide UnhandledPromiseRejectionWarning on output
process.on("unhandledRejection", () => {})

// Mapping for POST/PUT/PATCH/DELETE
let mapping = {
  from: {
    memberSet: [
      {
        uri: "http://dewey.info/class/612.112/e23/",
        notation: [
          "612.112",
        ],
      },
    ],
  },
  to: {
    memberSet: [
      {
        uri: "http://www.wikidata.org/entity/Q42395",
        notation: [
          "Q42395",
        ],
      },
    ],
  },
  fromScheme: {
    uri: "http://dewey.info/scheme/edition/e23/",
    notation: [
      "DDC",
    ],
  },
  toScheme: {
    uri: "http://bartoc.org/en/node/1940",
    notation: [
      "WD",
    ],
  },
  creator: [
    {
      prefLabel: {
        de: "Stefan Peters (VZG)",
      },
      uri: user.uri,
    },
  ],
  type: [
    "http://www.w3.org/2004/02/skos/core#relatedMatch",
  ],
}

/*
const userNotOnWhitelist = {
  uri: "http://test2.user",
  name: "Test User",
  identities: {
    test: {},
  },
}
const tokenNotOnWhitelist = jwt.sign({ user: userNotOnWhitelist }, "test")
*/

const userMissingIdentity = {
  uri: "http://test.user",
  name: "Test User",
}
const tokenMissingIdentity = jwt.sign({ user: userMissingIdentity }, "test")

// no database connection required for /checkAuth
describe("GET /checkAuth", () => {
  const tests = [
    {
      test: "",
      token,
      body: {
        user: { name: "Test User", uri: "http://test.user" },
        access: {
          annotations: {
            create: true,
            delete: true,
            read: true,
            update: true,
          },
          concepts: {
            create: true,
            delete: false,
            read: true,
            update: true,
          },
          concordances: {
            create: true,
            delete: true,
            read: true,
            update: true,
          },
          mappings: {
            create: true,
            delete: true,
            read: true,
            update: true,
          },
          registries: {
            create: true,
            delete: true,
            read: true,
            update: true,
          },
          schemes: {
            create: true,
            delete: true,
            read: true,
            update: true,
          },
        },
      },
    },
    {
      test: "user in group",
      token: tokenWithGroup,
      query: { type: "concepts", action: "delete", identityName: "42" },
      body: { user: { name: "42", uri: "http://in-group.user" } },
    },
    /*
    {
      test: "user not on whitelist",
      token: tokenNotOnWhitelist,
    },
    {
      test: "missing identity",
      token: tokenMissingIdentity,
    },
    */
    {
      // identityProviders is set to null for annotations.delete
      test: "userMissingIdentity for delete annotations",
      query: { type: "annotations", action: "delete" },
      token: tokenMissingIdentity,
      body: { user: { uri: "http://test.user", name: "Test User" } },
    },
    {
      test: "missing identity for create annotations",
      query: { type: "annotations", action: "create" },
      tokenMissingIdentity,
    },
  ]

  for (let { test, token, query, body } of tests) {
    it(`${body ? "" : "not "}authorized ${test}`, done => {
      chai.request.execute(app)
        .get("/checkAuth")
        .query(query || {})
        .set("Authorization", `Bearer ${token}`)
        .end((err, res) => {
          if (body) {
            res.should.have.status(200)
            res.body.should.deep.equal(body)
          } else {
            res.should.have.status(403)
            res.body.should.be.an("object")
            res.body.error.should.be.eql("ForbiddenAccessError")
          }
          done()
        })
    })
  }
})

describe("Express Server", () => {
  before(async () => {
    const mongoUri = await setupInMemoryMongo({ replSet: false })
    process.env.MONGO_URI = mongoUri
    await createCollectionsAndIndexes()
  })

  after(async () => {
    // close server if you started one
    await teardownInMemoryMongo()
  })

  // 🗑 Drop DB before *and* after every single `it()` in this file
  dropDatabaseBeforeAndAfter()

  // 🔌 Sanity‐check that mongoose really is connected
  assertMongoDB()

  describe("GET /status", () => {

    it("should GET status ok = 1", done => {
      chai.request.execute(app)
        .get("/status")
        .end((err, res) => {
          res.should.have.status(200)
          res.body.should.be.a("object")
          res.body.ok.should.be.eql(1)
          res.body.config.should.be.a("object")
          res.headers["link"].should.contain("/openapi.json>; rel=\"service-desc\"")
          done()
        })
    })

    it("should pass JSON schema and contain expected values", done => {
      chai.request.execute(app)
        .get("/status")
        .end((err, res) => {
          res.should.have.status(200)
          res.body.should.be.a("object")
          assert.ok(validateStatus(res.body))
          res.body.config.auth.should.deep.equal({
            algorithm: "HS256",
            key: "", // don't leak symmetric key
            server: "https://example.org/login",
          })
          done()
        })
    })

    it("should GET status.schema.json", done => {
      chai.request.execute(app)
        .get("/status.schema.json")
        .end((err, res) => {
          res.should.have.status(200)
          done()
        })
    })

  })

  describe("GET /openapi.json", () => {
    it("should return service description", done => {
      chai.request.execute(app)
        .get("/openapi.json")
        .end((err, res) => {
          res.should.have.status(200)
          res.body.should.be.a("object")
          const openapi = res.body.paths
          assert.deepEqual(Object.keys(openapi).sort(), [
            "/ancestors",
            "/annotations",
            "/annotations/{id}",
            "/checkAuth",
            "/concepts",
            "/concepts/ancestors",
            "/concepts/narrower",
            "/concepts/search",
            "/concepts/suggest",
            "/concordances",
            "/concordances/{id}",
            "/data",
            "/mappings",
            "/mappings/apply",
            "/mappings/infer",
            "/mappings/suggest",
            "/mappings/voc",
            "/mappings/{id}",
            "/narrower",
            "/openapi.json",
            "/registries",
            "/registries/suggest",
            "/search",
            "/status",
            "/suggest",
            "/validate",
            "/voc",
            "/voc/concepts",
            "/voc/search",
            "/voc/suggest",
            "/voc/top",
          ])
          assert.deepEqual(Object.keys(openapi).filter(path => openapi[path].get?.deprecated).sort(), [
            "/ancestors",
            "/narrower",
            "/search",
            "/suggest",
          ])
          done()
        })
    })

    it("should be a valid OpenAPI Description", async () => {
      const res = await chai.request.execute(app).get("/openapi.json")
      const result = await new Validator().validate(res.body)
      assert.ok(result.valid, JSON.stringify(result.errors, null, 2))
    })

    it("should define all path parameters", async () => {
      const { paths } = (await chai.request.execute(app).get("/openapi.json")).body
      for (const [path, item] of Object.entries(paths)) {
        const pathParameters = (item.parameters || []).map(({ $ref }) => $ref.split("/").pop())
        for (const [, name] of path.matchAll(/\{(\w+)\}/g)) {
          assert.ok(pathParameters.includes(name), `missing path parameter ${name} in ${path}`)
        }
      }
    })

    it("should not have trailing slashes in paths", async () => {
      const { paths } = (await chai.request.execute(app).get("/openapi.json")).body
      for (const path of Object.keys(paths)) {
        assert.ok(path === "/" || !path.endsWith("/"), `trailing slash in ${path}`)
      }
    })

    it("should define responses of all operations", async () => {
      const { paths } = (await chai.request.execute(app).get("/openapi.json")).body
      for (const [path, item] of Object.entries(paths)) {
        for (const [method, operation] of Object.entries(item).filter(([method]) => method !== "parameters")) {
          assert.ok(operation.responses, `missing responses in ${method.toUpperCase()} ${path}`)
        }
      }
    })

    it("should document all query parameters of GET /voc without duplicates", async () => {
      const { paths, components } = (await chai.request.execute(app).get("/openapi.json")).body
      const names = paths["/voc"].get.parameters
        .map(parameter => parameter.$ref ? components.parameters[parameter.$ref.split("/").pop()] : parameter)
        .map(({ name }) => name)
      for (const name of ["uri", "languages", "sort", "order", ...Object.keys(commonFields)]) {
        assert.ok(names.includes(name), `missing parameter ${name}`)
      }
      assert.equal(new Set(names).size, names.length)
    })
  })

  describe("GET /concordances", () => {

    it("should GET an empty array", done => {
      chai.request.execute(app)
        .get("/concordances")
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("0")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(0)
          done()
        })
    })

    it("should GET two concordances", done => {
      // Add concordances to database
      cpexec("NODE_ENV=test ./bin/import.js concordances ./test/concordances/concordances.ndjson", (err) => {
        if (err) {
          done(err)
          return
        }
        chai.request.execute(app)
          .get("/concordances")
          .end((err, res) => {
            res.should.have.status(200)
            res.should.have.header("Link")
            res.should.have.header("X-Total-Count")
            res.headers["x-total-count"].should.be.eql("2")
            res.body.should.be.a("array")
            res.body.length.should.be.eql(2)
            done()
          })
      })
    })

  })

  describe("/concordances write access", () => {

    // Make sure schemes are imported
    before(done => {
      cpexec("NODE_ENV=test ./bin/import.js schemes ./test/terminologies/terminologies.json", (err) => {
        if (err) {
          done(err)
        }
        done()
      })
    })

    it("should not POST a concordance without fromScheme/toScheme", done => {
      chai.request.execute(app)
        .post("/concordances")
        .set("Authorization", `Bearer ${token}`)
        .send({})
        .end((err, res) => {
          res.should.have.status(422)
          done()
        })
    })

    it("should not POST a concordance with unknown fromScheme", done => {
      chai.request.execute(app)
        .post("/concordances")
        .set("Authorization", `Bearer ${token}`)
        .send({
          fromScheme: { uri: "unknown:uri" },
        })
        .end((err, res) => {
          res.should.have.status(422)
          done()
        })
    })

    it("should POST a concordance", done => {
      const concordance = {
        fromScheme: { uri: "http://bartoc.org/en/node/241" },
        toScheme: { uri: "http://bartoc.org/en/node/313" },
        notation: ["ddc_stw_test"],
      }
      chai.request.execute(app)
        .post("/concordances")
        .set("Authorization", `Bearer ${token}`)
        .send(concordance)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.should.be.a("object")
          // Check URI
          assert.ok(res.body.uri.endsWith(`/${concordance.notation[0]}`))
          // Should update fromScheme URI
          assert.strictEqual(res.body.fromScheme.uri, "http://dewey.info/scheme/edition/e23/", "Expected fromScheme.uri to be updated with main URI from database.")
          done()
        })
    })

    let createdConcordance, created_id
    it("should POST a concordance and create an identifier for it", done => {
      const concordance = {
        fromScheme: { uri: "http://bartoc.org/en/node/241" },
        toScheme: { uri: "http://bartoc.org/en/node/313" },
      }
      chai.request.execute(app)
        .post("/concordances")
        .set("Authorization", `Bearer ${token}`)
        .send(concordance)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.should.be.a("object")
          createdConcordance = res.body
          created_id = res.body.uri.substring(res.body.uri.lastIndexOf("/") + 1)
          // Check notation
          assert.strictEqual(res.body.notation && res.body.notation.length, 1)
          const id = res.body.notation[0]
          assert.ok(isValidUuid(id))
          // Check URI
          assert.ok(res.body.uri.endsWith(`/${id}`))
          done()
        })
    })

    it("should be able to retrieve concordance via GET /data", async () => {
      const res = await chai.request.execute(app)
        .get("/data")
        .query({
          uri: createdConcordance.uri,
        })
      assert.ok(res.body[0])
      assert.deepStrictEqual(res.body[0], {
        type: ["http://rdf-vocabulary.ddialliance.org/xkos#Correspondence"],
        ...createdConcordance,
      })
    })

    it("should PUT a concordance", done => {
      createdConcordance.scopeNote = { en: ["Test"] }
      chai.request.execute(app)
        .put(`/concordances/${created_id}`)
        .set("Authorization", `Bearer ${token}`)
        .send(createdConcordance)
        .end((err, res) => {
          assert.equal(res.status, 200)
          assert.deepStrictEqual(res.body.scopeNote, createdConcordance.scopeNote)
          // `modified` should be updated
          assert.notStrictEqual(res.body.modified, createdConcordance.modified)

          createdConcordance = res.body
          done()
        })
    })

    it("should PUT a concordance, but not change certain properties", done => {
      createdConcordance.fromScheme = { uri: "test" }
      createdConcordance.toScheme = { uri: "test" }
      createdConcordance.extent = "5000"
      createdConcordance._id = "abc"
      chai.request.execute(app)
        .put(`/concordances/${created_id}`)
        .set("Authorization", `Bearer ${token}`)
        .send(createdConcordance)
        .end((err, res) => {
          assert.equal(res.status, 200)
          // Check that properties were not taken from adjustments
          for (const prop of ["fromScheme", "toScheme", "extent", "_id"]) {
            assert.notStrictEqual(res.body[prop], createdConcordance[prop])
          }
          // `modified` should be updated
          assert.notStrictEqual(res.body.modified, createdConcordance.modified)

          createdConcordance = res.body
          done()
        })
    })

    it("should not PUT a concordance that doesn't validate", done => {
      chai.request.execute(app)
        .put(`/concordances/${created_id}`)
        .set("Authorization", `Bearer ${token}`)
        .send(Object.assign({}, createdConcordance, { scopeNote: 0 }))
        .end((err, res) => {
          assert.equal(res.status, 422)
          done()
        })
    })

    it("should PATCH a concordance", done => {
      const change = { scopeNote: { en: ["Test 2"] } }
      chai.request.execute(app)
        .patch(`/concordances/${created_id}`)
        .set("Authorization", `Bearer ${token}`)
        .send(change)
        .end((err, res) => {
          assert.equal(res.status, 200)
          assert.deepStrictEqual(res.body.scopeNote, change.scopeNote)
          // `modified` should be updated
          assert.notStrictEqual(res.body.modified, createdConcordance.modified)

          createdConcordance = res.body
          done()
        })
    })

    it("should not PATCH certain properties of a concordance", done => {
      const change = { fromScheme: { uri: "test" } }
      chai.request.execute(app)
        .patch(`/concordances/${created_id}`)
        .set("Authorization", `Bearer ${token}`)
        .send(change)
        .end((err, res) => {
          assert.equal(res.status, 422)
          done()
        })
    })

    it("should not PATCH a concordance change that doesn't validate", done => {
      chai.request.execute(app)
        .put(`/concordances/${created_id}`)
        .set("Authorization", `Bearer ${token}`)
        .send({ scopeNote: 0 })
        .end((err, res) => {
          assert.equal(res.status, 422)
          done()
        })
    })

    let mapping_id
    let createdMapping
    it("should POST a mapping, then PATCH it with existing concordance", done => {
      let mapping = {
        fromScheme: createdConcordance.fromScheme,
        toScheme: createdConcordance.toScheme,
        from: { memberSet: [{ uri: "urn:test:concept" }] },
        to: { memberSet: [] },
      }
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(mapping)
        .end((err, res) => {
          assert.equal(res.status, 201)
          mapping_id = res.body.uri.substring(res.body.uri.lastIndexOf("/") + 1)
          const modified = res.body.modified
          chai.request.execute(app)
            .patch(`/mappings/${mapping_id}`)
            .set("Authorization", `Bearer ${token}`)
            .send({ partOf: [{ uri: createdConcordance.uri }] })
            .end((err, res) => {
              assert.equal(res.status, 200)
              assert.equal(res.body.partOf[0].uri, createdConcordance.uri)
              // modified should NOT change if only concordance was updated
              assert.strictEqual(res.body.modified, modified)
              createdMapping = res.body
              done()
            })
        })
    })

    it("should be able to retrieve mapping via GET /data", async () => {
      const res = await chai.request.execute(app)
        .get("/data")
        .query({
          uri: createdMapping.uri,
        })
      assert.ok(res.body[0])
      assert.deepStrictEqual(res.body[0], createdMapping)
    })

    it("should have updated extent and modified of concordance", done => {
      chai.request.execute(app)
        .get(`/concordances/${created_id}`)
        .end((err, res) => {
          assert.equal(res.status, 200)
          assert.equal(res.body.uri, createdConcordance.uri)
          assert.equal(res.body.extent, "1")
          assert.notStrictEqual(res.body.modified, createdConcordance.modified)
          done()
        })
    })

    it("should return mapping when requesting mappings with partOf parameter", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({
          partOf: createdConcordance.uri,
        })
        .end((err, res) => {
          assert.equal(res.status, 200)
          assert.ok(Array.isArray(res.body))
          assert.equal(res.body.length, 1)
          done()
        })
    })

    it("should return mapping when requesting mappings with partOf=any", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({
          partOf: "any",
        })
        .end((err, res) => {
          assert.equal(res.status, 200)
          assert.ok(Array.isArray(res.body))
          assert.equal(res.body.length, 1)
          done()
        })
    })

    it("should return no mappings when requesting mappings with partOf=none", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({
          partOf: "none",
        })
        .end((err, res) => {
          assert.equal(res.status, 200)
          assert.ok(Array.isArray(res.body))
          assert.equal(res.body.length, 0)
          done()
        })
    })

    it("should return an error on PATCH mapping if the target concordance does not exist", done => {
      chai.request.execute(app)
        .patch(`/mappings/${mapping_id}`)
        .set("Authorization", `Bearer ${token}`)
        .send({ partOf: [{ uri: "abcdef" }] })
        .end((err, res) => {
          assert.equal(res.status, 422)
          done()
        })
    })

    it("should not allow PATCHing a mapping with new fromScheme if it belongs to a concordance (1/2)", done => {
      chai.request.execute(app)
        .patch(`/mappings/${mapping_id}`)
        .set("Authorization", `Bearer ${token}`)
        .send({ fromScheme: { uri: "http://bartoc.org/en/node/313" } })
        .end((err, res) => {
          assert.equal(res.status, 422)
          done()
        })
    })

    it("should not allow PUTing a mapping with new toScheme if it belongs to a concordance (2/2)", done => {
      chai.request.execute(app)
        .put(`/mappings/${mapping_id}`)
        .set("Authorization", `Bearer ${token}`)
        .send(Object.assign({}, createdMapping, { toScheme: { uri: "http://bartoc.org/en/node/241" } }))
        .end((err, res) => {
          assert.equal(res.status, 422)
          done()
        })
    })

    it("should not DELETE a concordance with mappings", done => {
      chai.request.execute(app)
        .delete(`/concordances/${created_id}`)
        .set("Authorization", `Bearer ${token}`)
        .end((err, res) => {
          assert.equal(res.status, 400)
          done()
        })
    })

    it("should DELETE a mapping, then have extent of 0, then should DELETE a concordance without mappings", done => {
      chai.request.execute(app)
        .delete(`/mappings/${mapping_id}`)
        .set("Authorization", `Bearer ${token}`)
        .end((err, res) => {
          assert.equal(res.status, 204)
          chai.request.execute(app)
            .get(`/concordances/${created_id}`)
            .end((err, res) => {
              assert.equal(res.status, 200)
              assert.equal(res.body && res.body.extent, "0")
              chai.request.execute(app)
                .delete(`/concordances/${created_id}`)
                .set("Authorization", `Bearer ${token}`)
                .end((err, res) => {
                  assert.equal(res.status, 204)
                  done()
                })
            })
        })
    })

    it("should fail to DELETE a concordance that doesn't exist", done => {
      chai.request.execute(app)
        .delete(`/concordances/${created_id}`)
        .set("Authorization", `Bearer ${token}`)
        .end((err, res) => {
          assert.equal(res.status, 404)
          done()
        })
    })

    // Make sure schemes and concordances are reset afterwards
    after(done => {
      cpexec("yes | NODE_ENV=test ./bin/reset.js -t schemes && yes | NODE_ENV=test ./bin/reset.js -t concordances", (err) => {
        if (err) {
          done(err)
        }
        done()
      })
    })

  })

  describe("GET /mappings", () => {

    it("should GET an empty array", done => {
      chai.request.execute(app)
        .get("/mappings")
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("0")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(0)
          done()
        })
    })

    it("should GET three mappings", done => {
      // Add mappings to database
      cpexec("NODE_ENV=test ./bin/import.js mappings ./test/mappings/mapping-ddc-gnd.json", (err) => {
        if (err) {
          done(err)
          return
        }
        chai.request.execute(app)
          .get("/mappings")
          .end((err, res) => {
            res.should.have.status(200)
            res.should.have.header("Link")
            res.should.have.header("X-Total-Count")
            res.headers["x-total-count"].should.be.eql("3")
            res.body.should.be.a("array")
            res.body.length.should.be.eql(3)
            done()
          })
      })
    })

    it("should GET mappings as download=json", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({ download: "json" })
        .end((err, res) => {
          res.should.have.status(200)
          res.headers["content-disposition"].should.be.eql("attachment; filename=mappings.json")
          res.headers["content-type"].should.be.eql("application/json; charset=utf-8")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(3)
          done()
        })
    })

    it("should GET mappings as download=ndjson", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({ download: "ndjson" })
        .end((err, res) => {
          res.should.have.status(200)
          res.headers["content-disposition"].should.be.eql("attachment; filename=mappings.ndjson")
          res.headers["content-type"].should.be.eql("application/x-ndjson; charset=utf-8")
          res.body.toString().split("\n").filter(Boolean).map(JSON.parse).length.should.be.eql(3)
          done()
        })
    })

    it("should GET mappings as download=csv", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({ download: "csv" })
        .end((err, res) => {
          res.should.have.status(200)
          res.headers["content-disposition"].should.be.eql("attachment; filename=mappings.csv")
          res.headers["content-type"].should.be.eql("text/csv; charset=utf-8")
          const csv = res.text.split("\n").filter(Boolean)
          csv.length.should.be.eql(4)
          csv[0].should.be.eql("\"fromScheme\",\"fromNotation\",\"toScheme\",\"toNotation\",\"toNotation2\",\"toNotation3\",\"toNotation4\",\"toNotation5\",\"type\",\"creator\"")
          done()
        })
    })

    it("should sort mappings by mappingRelevance ascending", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({
          sort: "mappingRelevance",
          order: "asc",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("3")
          res.body.should.be.a("array")
          assert.ok(res.body[0].mappingRelevance <= res.body[1].mappingRelevance)
          assert.ok(res.body[1].mappingRelevance <= res.body[2].mappingRelevance)
          done()
        })
    })

    it("should not include items for limit=0", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({
          limit: 0,
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.headers["x-total-count"].should.be.eql("3")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(0)
          done()
        })
    })

    it("should paginate mappings properly", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({
          limit: 2,
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("3")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(2)
          chai.request.execute(app)
            .get("/mappings")
            .query({
              limit: 2,
              offset: 2,
            })
            .end((err, res) => {
              res.should.have.status(200)
              res.should.have.header("Link")
              res.should.have.header("X-Total-Count")
              res.headers["x-total-count"].should.be.eql("3")
              res.body.should.be.a("array")
              res.body.length.should.be.eql(1)
              done()
            })
        })
    })

    it("should GET one mapping with URL parameter", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({
          to: "http://d-nb.info/gnd/4499720-6",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(1)
          const mapping = res.body[0]
          mapping.from.memberChoice[0].uri.should.be.eql("http://dewey.info/class/612.112/e22/")
          mapping.uri.should.be.a("string")
          mapping.uri.endsWith("dc2f1987-de06-5237-b58c-aff2c066cb92").should.be.eql(true)
          done()
        })
    })

    it("should GET one mapping with URL parameter (with direction = backward)", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({
          from: "http://d-nb.info/gnd/4499720-6",
          direction: "backward",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(1)
          res.body[0].from.memberChoice[0].uri.should.be.eql("http://dewey.info/class/612.112/e22/")
          done()
        })
    })

    it("should handle direction=both correctly when both from and fromScheme are given", async () => {
      const res = await chai.request.execute(app)
        .get("/mappings")
        .query({
          from: "http://d-nb.info/gnd/4074195-3",
          fromScheme: "DDC",
          direction: "both",
        })
      assert.strictEqual(res.body?.length, 0)
    })

    it("should handle direction=both correctly for edge case with from and toScheme (#219)", async () => {
      const res = await chai.request.execute(app)
        .get("/mappings")
        .query({
          from: "612.112",
          toScheme: "DDC",
          direction: "both",
        })
      assert.strictEqual(res.body?.length, 0)
    })

    it("should handle combination of direction=both and mode=or correctly", async () => {
      const res = await chai.request.execute(app)
        .get("/mappings")
        .query({
          from: "http://d-nb.info/gnd/4074195-3",
          to: "612.112",
          direction: "both",
          mode: "or",
        })
      assert.strictEqual(res.body?.length, 3)
    })

    it("should GET only mappings from GND", done => {
      // Add mappings to database
      cpexec("yes | NODE_ENV=test ./bin/reset.js -t mappings && NODE_ENV=test ./bin/import.js mappings ./test/mappings/mappings-ddc.json", (err) => {
        if (err) {
          done(err)
          return
        }
        chai.request.execute(app)
          .get("/mappings")
          .query({
            to: "612.112",
            fromScheme: "GND",
          })
          .end((err, res) => {
            res.should.have.status(200)
            res.should.have.header("Link")
            res.should.have.header("X-Total-Count")
            res.headers["x-total-count"].should.be.eql("2")
            res.body.should.be.a("array")
            res.body.length.should.be.eql(2)
            done()
          })
      })
    })

    it("should have identifiers for all mappings", done => {
      chai.request.execute(app)
        .get("/mappings")
        .end((err, res) => {
          res.should.have.status(200)
          res.body.should.be.a("array")
          for (let mapping of res.body) {
            mapping.identifier.should.be.a("array")
            mapping.identifier.filter(id => id.startsWith("urn:jskos:mapping:")).length.should.be.eql(2)
            mapping.identifier.filter(id => id.startsWith("mapping:")).length.should.be.eql(1)
          }
          done()
        })
    })

    it("should GET mappings by identifier", done => {
      chai.request.execute(app)
        .get("/mappings")
        .query({
          identifier: "urn:jskos:mapping:content:ecfbefed9712bf4b5c90269ddbb6788bff15b7d6|urn:jskos:mapping:content:fa693e08d92696e453208ce478e988434cc73a0e",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("2")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(2)
          done()
        })
    })

    it("should POST a mapping, then GET it using its URI with the identifier parameter, then DELETE it again", done => {
      let uri, _id
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(mapping)
        .then(res => {
          res.should.have.status(201)
          res.body.should.be.a("object")
          res.body.uri.should.be.a("string")
          uri = res.body.uri
          // _id needed for deletion later
          _id = res.body.uri.substring(res.body.uri.lastIndexOf("/") + 1)
          chai.request.execute(app)
            .get("/mappings")
            .query({
              identifier: uri,
            })
            .end((err, res) => {
              res.should.have.status(200)
              res.body.should.be.a("array")
              res.body.length.should.be.eql(1)
              res.body[0].uri.should.be.eql(uri)
              // DELETE the mapping
              chai.request.execute(app).delete(`/mappings/${_id}`).set("Authorization", `Bearer ${token}`).end((err, res) => {
                res.should.have.status(204)
                done()
              })
            })
        })
    })

  })

  describe("GET /mappings/:_id", () => {

    it("should GET error 404 if ID does not exist", done => {
      chai.request.execute(app)
        .get("/mappings/5bf3dad9ad10c2917066d8af")
        .end((err, res) => {
          res.should.have.status(404)
          done()
        })
    })

    it("should POST a mapping, then GET the mapping with its uri, then DELETE it with its uri", done => {
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(mapping)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.should.be.a("object")
          res.body.uri.should.be.a("string")
          let _id = res.body.uri.substring(res.body.uri.lastIndexOf("/") + 1)
          chai.request.execute(app).get(`/mappings/${_id}`).end((err, res) => {
            res.should.have.status(200)
            res.body.should.be.a("object")
            // Due to chai, the URL will be different, so we will remove it from the objects
            _.isEqual(_.omit(res.body, ["uri", "identifier", "creator", "created", "modified", "@context"]), _.omit(mapping, ["creator"])).should.be.eql(true)
            chai.request.execute(app).delete(`/mappings/${_id}`).set("Authorization", `Bearer ${token}`).end((err, res) => {
              res.should.have.status(204)
              done()
            })
          })
        })
    })

  })

  describe("GET /mappings/voc", () => {

    // Reinsert mappings again
    before(done => {
      cpexec("yes | NODE_ENV=test ./bin/reset.js -t mappings && NODE_ENV=test ./bin/import.js mappings ./test/mappings/mappings-ddc.json", (err) => {
        if (err) {
          done(err)
          return
        }
        done()
      })
    })

    it("should GET appropriate results", done => {
      chai.request.execute(app)
        .get("/mappings/voc")
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("3")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(3)
          done()
        })
    })

    it("should GET appropriate results with mode=and", done => {
      chai.request.execute(app)
        .get("/mappings/voc")
        .query({
          from: "http://dewey.info/class/612.112/e23/",
          to: "http://rvk.uni-regensburg.de/nt/WW_8840",
          mode: "and",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("2")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(2)
          let total = res.body.reduce((total, current) => {
            return total + (current.fromCount || 0) + (current.toCount || 0)
          }, 0)
          total.should.be.eql(2)
          done()
        })
    })

    it("should GET appropriate results with mode=or", done => {
      chai.request.execute(app)
        .get("/mappings/voc")
        .query({
          from: "http://dewey.info/class/612.112/e23/",
          to: "http://rvk.uni-regensburg.de/nt/WW_8840",
          mode: "or",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("2")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(2)
          let total = res.body.reduce((total, current) => {
            return total + (current.fromCount || 0) + (current.toCount || 0)
          }, 0)
          total.should.be.eql(8)
          done()
        })
    })

  })

  describe("GET /mappings/suggest", () => {

    it("should GET correct suggestions", done => {
      let search = "6"
      chai.request.execute(app)
        .get("/mappings/suggest")
        .query({
          search,
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("3")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(4)
          res.body[0].should.be.eql(search)
          res.body[1].should.be.a("array")
          res.body[1].length.should.be.eql(3)
          res.body[2].length.should.be.eql(3)
          res.body[3].length.should.be.eql(0)
          done()
        })
    })

  })

  describe("POST /mappings", () => {

    it("should POST a mapping", done => {
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(mapping)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.should.be.a("object")
          // Test equality with posted mapping
          _.isEqual(res.body.from, mapping.from).should.be.eql(true)
          _.isEqual(res.body.to, mapping.to).should.be.eql(true)
          _.isEqual(res.body.fromScheme, mapping.fromScheme).should.be.eql(true)
          _.isEqual(res.body.toScheme, mapping.toScheme).should.be.eql(true)
          // Should add mapping identifiers
          res.body.identifier.should.be.a("array")
          // Should add url
          res.body.uri.should.be.a("string")
          done()
        })
    })

    it("should not POST a mapping with `partOf` property", done => {
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(Object.assign({}, mapping, { partOf: [ { uri: "..." } ] }))
        .end((err, res) => {
          res.should.have.status(422)
          done()
        })
    })

    it("should POST a mapping with valid URI", done => {
      let uri, _id
      // 1. POST a new mapping
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(mapping)
        .end((err, res) => {
          res.should.have.status(201)
          uri = res.body.uri
          _id = uri.substring(uri.lastIndexOf("/") + 1)
          // 2. DELETE that mapping
          chai.request.execute(app).delete(`/mappings/${_id}`).set("Authorization", `Bearer ${token}`).end((err, res) => {
            res.should.have.status(204)
            // 3. POST new mapping with same valid URI as previous POSTED mapping
            chai.request.execute(app)
              .post("/mappings")
              .set("Authorization", `Bearer ${token}`)
              .send(Object.assign({ uri }, mapping))
              .end((err, res) => {
                res.should.have.status(201)
                res.body.should.be.a("object")
                res.body.uri.should.be.eql(uri)
                done()
              })
          })
        })
    })

    it("should not POST a mapping with already existing URI", done => {
      let uri
      // 1. POST a new mapping
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(mapping)
        .end((err, res) => {
          res.should.have.status(201)
          uri = res.body.uri
          // 2. POST new mapping with same URI as previous POSTED mapping
          chai.request.execute(app)
            .post("/mappings")
            .set("Authorization", `Bearer ${token}`)
            .send(Object.assign({ uri }, mapping))
            .end((err, res) => {
              res.should.have.status(422)
              done()
            })
        })
    })

    it("should keep URI in identifier when POSTing a mapping with invalid URI", done => {
      let uri, _id
      // 1. POST a new mapping
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(mapping)
        .end((err, res) => {
          res.should.have.status(201)
          uri = res.body.uri
          _id = uri.substring(uri.lastIndexOf("/") + 1)
          // 2. DELETE that mapping
          chai.request.execute(app).delete(`/mappings/${_id}`).set("Authorization", `Bearer ${token}`).end((err, res) => {
            res.should.have.status(204)
            // 3. POST new mapping with slightly modified URI as previous POSTED mapping
            chai.request.execute(app)
              .post("/mappings")
              .set("Authorization", `Bearer ${token}`)
              .send(Object.assign({ uri: uri.substring(0, uri.length - 1) }, mapping))
              .end((err, res) => {
                res.should.have.status(201)
                res.body.should.be.a("object")
                res.body.uri.should.not.be.eql(uri)
                res.body.identifier.should.be.an("array")
                res.body.identifier.includes(uri.substring(0, uri.length - 1)).should.be.eql(true)
                done()
              })
          })
        })
    })

    it("should parse SSSOM/TSV body and reject due to missing fromScheme (text/tab-separated-values)", done => {
      // SSSOM/TSV input without fromScheme/toScheme: parsed correctly but rejected by service validation
      const sssomTsv = [
        "#mapping_set_id: https://example.org/test-mappings",
        "#license: https://creativecommons.org/licenses/by/4.0/",
        "#curie_map:",
        "#  DDC: http://dewey.info/class/",
        "#  GND: http://d-nb.info/gnd/",
        "subject_id\tpredicate_id\tobject_id\tmapping_justification",
        "DDC:612.112/e23/\tskos:exactMatch\tGND:4074195-3\tsemapv:ManualMappingCuration",
      ].join("\n")
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .set("Content-Type", "text/tab-separated-values")
        .send(sssomTsv)
        .end((err, res) => {
          // 422 because fromScheme is missing (expected behavior — SSSOM parsed correctly)
          res.should.have.status(422)
          done()
        })
    })

    it("should parse SSSOM/TSV body (application/sssom+tsv) and reject due to missing fromScheme", done => {
      const sssomTsv = [
        "#mapping_set_id: https://example.org/test-mappings",
        "#license: https://creativecommons.org/licenses/by/4.0/",
        "#curie_map:",
        "#  DDC: http://dewey.info/class/",
        "#  GND: http://d-nb.info/gnd/",
        "subject_id\tpredicate_id\tobject_id\tmapping_justification",
        "DDC:612.112/e23/\tskos:exactMatch\tGND:4074195-3\tsemapv:ManualMappingCuration",
      ].join("\n")
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .set("Content-Type", "application/sssom+tsv")
        .send(sssomTsv)
        .end((err, res) => {
          // 422 because fromScheme is missing (expected behavior — SSSOM parsed correctly)
          res.should.have.status(422)
          done()
        })
    })

    it("should return 400 MalformedBodyError for malformed SSSOM/TSV", done => {
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .set("Content-Type", "application/sssom+tsv")
        .send("xxx")
        .end((err, res) => {
          res.should.have.status(400)
          res.body.should.have.property("error", "MalformedBodyError")
          res.body.should.have.property("position")
          done()
        })
    })

    it("should reject SSSOM/TSV body on non-mappings endpoint", done => {
      const sssomTsv = "subject_id\tpredicate_id\tobject_id\tmapping_justification\n"
      chai.request.execute(app)
        .post("/voc")
        .set("Content-Type", "text/tab-separated-values")
        .send(sssomTsv)
        .end((err, res) => {
          res.should.have.status(422)
          done()
        })
    })

    it("should POST a mapping without fromScheme/toScheme when scheme=ignore", done => {
      const mappingWithoutSchemes = {
        type: ["http://www.w3.org/2004/02/skos/core#exactMatch"],
        from: { memberSet: [{ uri: "http://dewey.info/class/612.112/e23/" }] },
        to: { memberSet: [{ uri: "http://d-nb.info/gnd/4074195-3" }] },
      }
      chai.request.execute(app)
        .post("/mappings")
        .query({ scheme: "ignore" })
        .set("Authorization", `Bearer ${token}`)
        .send(mappingWithoutSchemes)
        .end((err, res) => {
          res.should.have.status(201)
          done()
        })
    })

    it("should POST a mapping with scheme=given and apply fromScheme/toScheme from SSSOM metadata", done => {
      const sssomTsv = [
        "#mapping_set_id: https://example.org/test-mappings",
        "#license: https://creativecommons.org/licenses/by/4.0/",
        "#curie_map:",
        "#  DDC: http://dewey.info/class/",
        "#  GND: http://d-nb.info/gnd/",
        "#  bartoc: http://bartoc.org/en/node/",
        "#subject_source: bartoc:241",
        "#object_source: bartoc:430",
        "subject_id\tpredicate_id\tobject_id\tmapping_justification",
        "DDC:612.112/e23/\tskos:exactMatch\tGND:4074195-3\tsemapv:ManualMappingCuration",
      ].join("\n")
      chai.request.execute(app)
        .post("/mappings")
        .query({ scheme: "given" })
        .set("Authorization", `Bearer ${token}`)
        .set("Content-Type", "text/tab-separated-values")
        .send(sssomTsv)
        .end((err, res) => {
          res.should.have.status(201)
          const mapping = Array.isArray(res.body) ? res.body[0] : res.body
          assert.ok(mapping?.fromScheme?.uri, "fromScheme should be set from SSSOM metadata")
          assert.ok(mapping?.toScheme?.uri, "toScheme should be set from SSSOM metadata")
          done()
        })
    })

    describe("scheme=lookup with concepts in DB", () => {
      const db = app.connection
      before(async () => {
        await db.collection("terminologies").insertMany([
          { _id: "http://bartoc.org/en/node/241", uri: "http://bartoc.org/en/node/241" },
          { _id: "http://bartoc.org/en/node/430", uri: "http://bartoc.org/en/node/430" },
        ])
        await db.collection("concepts").insertMany([
          { _id: "http://dewey.info/class/612.112/e23/", uri: "http://dewey.info/class/612.112/e23/", inScheme: [{ uri: "http://bartoc.org/en/node/241" }] },
          { _id: "http://d-nb.info/gnd/4074195-3", uri: "http://d-nb.info/gnd/4074195-3", inScheme: [{ uri: "http://bartoc.org/en/node/430" }] },
        ])
      })
      after(async () => {
        await db.collection("terminologies").deleteMany({ _id: { $in: ["http://bartoc.org/en/node/241", "http://bartoc.org/en/node/430"] } })
        await db.collection("concepts").deleteMany({ _id: { $in: ["http://dewey.info/class/612.112/e23/", "http://d-nb.info/gnd/4074195-3"] } })
      })

      it("should POST a mapping with scheme=lookup and resolve fromScheme/toScheme from DB", async () => {
        const mappingWithoutSchemes = {
          type: ["http://www.w3.org/2004/02/skos/core#exactMatch"],
          from: { memberSet: [{ uri: "http://dewey.info/class/612.112/e23/" }] },
          to: { memberSet: [{ uri: "http://d-nb.info/gnd/4074195-3" }] },
        }
        const res = await chai.request.execute(app)
          .post("/mappings")
          .query({ scheme: "lookup" })
          .set("Authorization", `Bearer ${token}`)
          .send(mappingWithoutSchemes)
        res.should.have.status(201)
        assert.ok(res.body.fromScheme?.uri, "fromScheme should be resolved via lookup")
        assert.ok(res.body.toScheme?.uri, "toScheme should be resolved via lookup")
      })
    })

    it("should reject a mapping with scheme=lookup when scheme cannot be determined", done => {
      const mappingUnknownUris = {
        type: ["http://www.w3.org/2004/02/skos/core#exactMatch"],
        from: { memberSet: [{ uri: "http://unknown.example.org/concept/1" }] },
        to: { memberSet: [{ uri: "http://unknown.example.org/concept/2" }] },
      }
      chai.request.execute(app)
        .post("/mappings")
        .query({ scheme: "lookup" })
        .set("Authorization", `Bearer ${token}`)
        .send(mappingUnknownUris)
        .end((err, res) => {
          res.should.have.status(422)
          done()
        })
    })

    it("should bulk POST mappings properly", done => {
      const fromScheme = { uri: "urn:test:fromScheme" }
      const toScheme = { uri: "urn:test:toScheme" }
      const from = { memberSet: [{ uri: "urn:test:fromConcept" }] }
      const to = { memberSet: [] }
      const mappingToBeUpdated = { fromScheme, from, toScheme, to }
      const update = { from: { memberSet: [{ uri: "urn:test:fromConceptUpdate" }] } }
      const bulkMappings = [
        // Two empty mappings that are still valid
        { fromScheme, from, toScheme, to },
        { fromScheme, from, toScheme, to },
        // One invalid mapping that should be ignored
        {
          partOf: [{}],
        },
      ]
      // 1. Post normal mapping
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(mappingToBeUpdated)
        .end((error, res) => {
          res.should.have.status(201)
          res.body.should.be.an("object")
          res.body.uri.should.be.a("string")
          assert.notDeepEqual(res.body.fromScheme, update.fromScheme)
          mappingToBeUpdated.uri = res.body.uri
          let _id = res.body.uri.substring(res.body.uri.lastIndexOf("/") + 1)
          // Add update to bulk mappings
          bulkMappings.push(Object.assign({}, mappingToBeUpdated, update))
          // 2. Post bulk mappings
          chai.request.execute(app)
            .post("/mappings")
            .query({
              bulk: true,
            })
            .set("Authorization", `Bearer ${token}`)
            .send(bulkMappings)
            .end((error, res) => {
              assert.equal(error, null)
              res.should.have.status(201)
              res.body.should.be.an("array")
              assert.equal(res.body.length, bulkMappings.length - 1)
              // 3. Check updated mapping
              chai.request.execute(app)
                .get(`/mappings/${_id}`)
                .end((error, res) => {
                  assert.equal(error, null)
                  res.should.have.status(200)
                  res.body.should.be.an("object")
                  assert.deepEqual(res.body.from, update.from)
                  done()
                })
            })
        })
    })

  })

  describe("POST, then PUT mapping", () => {

    it("should POST a mapping, then PUT a changed mapping", done => {
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(mapping)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.uri.should.be.a("string")
          let _id = res.body.uri.substring(res.body.uri.lastIndexOf("/") + 1)
          // Adjust mapping
          let changedMapping = Object.assign({}, mapping, { type: ["http://www.w3.org/2004/02/skos/core#closeMatch"] })
          // PUT that mapping
          chai.request.execute(app)
            .put(`/mappings/${_id}`)
            .set("Authorization", `Bearer ${token}`)
            .send(changedMapping)
            .end((err, res) => {
              res.should.have.status(200)
              res.body.should.be.a("object")
              _.isEqual(res.body.type, mapping.type).should.be.eql(false)
              _.isEqual(res.body.type, changedMapping.type).should.be.eql(true)
              done()
            })
        })
    })

  })

  describe("POST, then PATCH mapping", () => {

    it("should POST a mapping, then PATCH the mapping", done => {
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(mapping)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.uri.should.be.a("string")
          let _id = res.body.uri.substring(res.body.uri.lastIndexOf("/") + 1)
          let patch = { type: ["http://www.w3.org/2004/02/skos/core#closeMatch"] }
          // PATCH that change
          chai.request.execute(app)
            .patch(`/mappings/${_id}`)
            .set("Authorization", `Bearer ${token}`)
            .send(patch)
            .end((err, res) => {
              res.should.have.status(200)
              res.body.should.be.a("object")
              _.isEqual(res.body.type, mapping.type).should.be.eql(false)
              _.isEqual(res.body.type, patch.type).should.be.eql(true)
              done()
            })
        })
    })

  })

  describe("POST, then DELETE mapping", () => {

    it("should POST a mapping, then DELETE the mapping", done => {
      chai.request.execute(app)
        .post("/mappings")
        .set("Authorization", `Bearer ${token}`)
        .send(mapping)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.uri.should.be.a("string")
          let _id = res.body.uri.substring(res.body.uri.lastIndexOf("/") + 1)
          // DELETE
          chai.request.execute(app)
            .delete(`/mappings/${_id}`)
            .set("Authorization", `Bearer ${token}`)
            .end((err, res) => {
              res.should.have.status(204)
              // Test if that mapping still exists
              chai.request.execute(app)
                .get(`/mappings/${_id}`)
                .set("Authorization", `Bearer ${token}`)
                .end((err, res) => {
                  res.should.have.status(404)
                  done()
                })
            })
        })
    })

  })

  describe("GET /voc", () => {

    it("should GET an empty array", done => {
      chai.request.execute(app)
        .get("/voc")
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("0")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(0)
          done()
        })
    })

    let vocs

    it("should GET three vocabularies", done => {
      // Add vocabularies and concepts to database
      cpexec("NODE_ENV=test ./bin/import.js --indexes && NODE_ENV=test ./bin/import.js schemes ./test/terminologies/terminologies.json && NODE_ENV=test ./bin/import.js concepts ./test/concepts/concepts-ddc-6-60-61-62.json", (err) => {
        if (err) {
          done(err)
          return
        }
        chai.request.execute(app)
          .get("/voc")
          .end((err, res) => {
            res.should.have.status(200)
            res.should.have.header("Link")
            res.should.have.header("X-Total-Count")
            res.headers["x-total-count"].should.be.eql("3")
            res.body.should.be.a("array")
            res.body.length.should.be.eql(3)
            vocs = res.body
            done()
          })
      })
    })

    it("should filter versionOf=any and versionOf=none with correct total counts", async () => {
      const db = app.connection
      const versionedUri = "http://dewey.info/scheme/edition/e23/"
      await db.collection("terminologies").updateOne(
        { _id: versionedUri },
        { $set: { versionOf: [{ uri: "http://example.org/version" }] } },
      )

      try {
        const any = await chai.request.execute(app)
          .get("/voc?versionOf=any")
        any.should.have.status(200)
        assert.strictEqual(any.body.length, 1)
        assert.strictEqual(any.body[0].uri, versionedUri)
        assert.strictEqual(any.headers["x-total-count"], "1")

        const none = await chai.request.execute(app)
          .get("/voc?versionOf=none")
        none.should.have.status(200)
        assert.strictEqual(none.body.length, 2)
        assert.strictEqual(none.headers["x-total-count"], "2")
      } finally {
        await db.collection("terminologies").updateOne(
          { _id: versionedUri },
          { $unset: { versionOf: "" } },
        )
      }
    })

    it("should also GET the three vocabularies at the /data endpoint", async () => {
      const res = await chai.request.execute(app)
        .get("/data")
        .query({
          uri: vocs.map(voc => voc.uri).join("|"),
        })
      // Unordered comparison through lodash
      assert(_.isEqual(
        res.body.sort((a,b) => a.uri.localeCompare(b.uri)),
        vocs.sort((a,b) => a.uri.localeCompare(b.uri)),
      ))
    })

    it("should support filtering by language", done => {
      chai.request.execute(app)
        .get("/voc?languages=fr")
        .end((err, res) => {
          res.body.length.should.be.eql(1)
          done()
        })
    })

    it("should support filtering by multiple languages", done => {
      chai.request.execute(app)
        .get("/voc?languages=it,jp,de")
        .end((err, res) => {
          res.body.length.should.be.eql(3)
          done()
        })
    })

    it("should support filtering by notation and enrich distributions", done => {
      chai.request.execute(app)
        .get("/voc?notation=DDC")
        .end((err, res) => {
          res.body.length.should.be.eql(1)
          const voc = res.body[0]
          const download = "/voc/concepts?uri=http%3A%2F%2Fdewey.info%2Fscheme%2Fedition%2Fe23%2F"
          const distributions = voc.distributions?.sort((a,b) => a.download.localeCompare(b.download))
          assert.deepEqual(distributions, [{
            download: `http://localhost:3000${download}&download=json`,
            mimetype: "application/json; charset=utf-8",
          },{
            download: `http://localhost:3000${download}&download=ndjson`,
            format: "http://format.gbv.de/jskos",
            mimetype: "application/x-ndjson; charset=utf-8",
          },{
            download: `https://coli-conc.gbv.de/api${download}&download=json`,
            mimetype: "application/json; charset=utf-8",
          },{
            download: `https://coli-conc.gbv.de/api${download}&download=ndjson`,
            format: "http://format.gbv.de/jskos",
            mimetype: "application/x-ndjson; charset=utf-8",
          }])
          // don't duplicate distributions
          voc.distributions.push(...voc.distributions)
          chai.request.execute(app).put("/voc")
            .set("Authorization", `Bearer ${token}`)
            .send(voc)
            .end((err, res) => {
              res.should.have.status(200)
              res.body.distributions.length.should.be.eql(4)
              done()
            })
        })
    })

    it("should support filtering by notations", done => {
      chai.request.execute(app)
        .get("/voc?notation=DDC|ASB")
        .end((err, res) => {
          res.body.length.should.be.eql(2)
          done()
        })
    })

    it("should support filtering by license", async () => {
      const res = await chai.request.execute(app)
        .get("/voc")
        .query({
          license: "http://creativecommons.org/licenses/by-nc-nd/3.0/",
        })
      assert.strictEqual(res.body.length, 1)
      assert.strictEqual(res.body[0].uri, "http://dewey.info/scheme/edition/e23/")
    })

    it("should support sorting by label", async () => {
      const res = await chai.request.execute(app)
        .get("/voc")
        .query({
          sort: "label",
        })
      assert.strictEqual(res.body[0].uri, "http://dewey.info/scheme/edition/e23/")
      assert.strictEqual(res.body[1].uri, "http://bartoc.org/en/node/732")
      assert.strictEqual(res.body[2].uri, "http://bartoc.org/en/node/313")
    })

    it("should support sorting by notation", async () => {
      const res = await chai.request.execute(app)
        .get("/voc")
        .query({
          sort: "notation",
        })
      // STW in our test does not have a notation, so it should be on top
      assert.strictEqual(res.body[0].uri, "http://bartoc.org/en/node/313")
      assert.strictEqual(res.body[1].uri, "http://bartoc.org/en/node/732")
      assert.strictEqual(res.body[2].uri, "http://dewey.info/scheme/edition/e23/")
    })

  })

  describe("GET /voc/top", () => {

    it("should GET one top concept", done => {
      chai.request.execute(app)
        .get("/voc/top")
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(1)
          res.body[0].should.be.a("object")
          res.body[0].uri.should.be.eql("http://dewey.info/class/6/e23/")
          done()
        })
    })

  })

  describe("GET /voc/concepts", () => {

    it("should GET all four DDC concepts", done => {
      chai.request.execute(app)
        .get("/voc/concepts")
        .query({
          uri: "http://dewey.info/scheme/edition/e23/",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("4")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(4)
          res.body[0].should.be.a("object")
          done()
        })
    })

  })

  describe("GET /voc/suggest", () => {

    it("should GET correct results for notation", done => {
      chai.request.execute(app)
        .get("/voc/suggest")
        .query({
          search: "dd",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          assert.deepStrictEqual(res.body, [
            "dd",
            [ "DDC Dewey Decimal Classification" ],
            [ "" ],
            [ "http://dewey.info/scheme/edition/e23/" ],
          ])
          done()
        })
    })

    // TODO: Maybe move somewhere else?
    it("should GET correct results for term (1)", done => {
      chai.request.execute(app)
        .get("/voc/suggest")
        .query({
          search: "Thesauru",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(4) // OpenSearch Suggest Format
          res.body[0].should.be.a("string")
          res.body[1].should.be.a("array")
          res.body[1].length.should.be.eql(1)
          done()
        })
    })

    // TODO: Maybe move somewhere else?
    it("should GET correct results for term (2)", done => {
      chai.request.execute(app)
        .get("/voc/suggest")
        .query({
          search: "Dewey",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(4) // OpenSearch Suggest Format
          res.body[0].should.be.a("string")
          res.body[1].should.be.a("array")
          res.body[1].length.should.be.eql(1)
          done()
        })
    })

  })

  describe("GET /voc/search", () => {
    // TODO
  })

  describe("GET /concepts", () => {

    it("should GET concepts without query", done => {
      chai.request.execute(app)
        .get("/concepts")
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("4")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(4)
          done()
        })
    })

    it("should GET one concept", done => {
      chai.request.execute(app)
        .get("/concepts")
        .query({
          uri: "http://dewey.info/class/61/e23/",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(1)
          res.body[0].should.be.a("object")
          res.body[0].prefLabel.de.should.be.eql("Medizin & Gesundheit")
          done()
        })
    })

    it("should GET one concept by notation", done => {
      chai.request.execute(app)
        .get("/concepts")
        .query({
          notation: "61",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(1)
          res.body[0].should.be.a("object")
          res.body[0].prefLabel.de.should.be.eql("Medizin & Gesundheit")
          done()
        })
    })

    let ddc6body, ddc6Query = {
      uri: "http://dewey.info/class/6/e23/",
      properties: "*",
    }

    it("should add properties narrower, ancestors, and annotations when using properties=*", done => {
      chai.request.execute(app)
        .get("/concepts")
        .query(ddc6Query)
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          assert.equal(res.headers["x-total-count"], "1")
          ddc6body = res.body
          assert.ok(Array.isArray(res.body))
          assert.equal(res.body.length, 1)
          const first = res.body[0]
          assert.ok(typeof first === "object")
          assert.equal(first.prefLabel?.de, "Technik, Medizin, angewandte Wissenschaften")
          // Check for properties
          assert.ok(Array.isArray(first.narrower))
          assert.ok(Array.isArray(first.ancestors))
          assert.ok(Array.isArray(first.annotations))
          assert.equal(first.narrower.length, 3)
          assert.equal(first.ancestors.length, 0)
          assert.equal(first.annotations.length, 0)
          done()
        })
    })

    it("should return the same data when requested via GET /data", async () => {
      const res = await chai.request.execute(app)
        .get("/concepts")
        .query(ddc6Query)
      assert.deepStrictEqual(res.body, ddc6body)
    })

    it("should remove properties when prefixed with -, but not when explicitly added again with +", async () => {
      // Request concept via /concepts endpoint
      const res = await chai.request.execute(app)
        .get("/concepts")
        .query({
          notation: "61",
          properties: "-notation,prefLabel,+notation",
        })
      res.should.have.status(200)
      res.should.have.header("Link")
      res.should.have.header("X-Total-Count")

      assert.equal(res.headers["x-total-count"], "1")
      assert.ok(Array.isArray(res.body))
      assert.equal(res.body.length, 1)
      const first = res.body[0]
      assert.ok(typeof first === "object")
      assert.ok(!first.prefLabel)
      assert.ok(!!first.notation)
      assert.equal(first.uri, "http://dewey.info/class/61/e23/")
    })

    it("should GET multiple concepts", done => {
      chai.request.execute(app)
        .get("/concepts")
        .query({
          uri: "http://dewey.info/class/60/e23/|http://dewey.info/class/61/e23/",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("2")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(2)
          res.body[0].should.be.a("object")
          res.body[1].should.be.a("object")
          done()
        })
    })

    it("should GET no concepts for different concept scheme", done => {
      chai.request.execute(app)
        .get("/concepts")
        .query({
          uri: "http://dewey.info/class/60/e23/|http://dewey.info/class/61/e23/",
          voc: "http://uri.gbv.de/terminology/bk/",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("0")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(0)
          done()
        })
    })

    it("should only GET concepts if voc is given", done => {
      chai.request.execute(app)
        .get("/concepts")
        .query({
          notation: "60|61|DDC",
          voc: "http://dewey.info/scheme/edition/e23/",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("2")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(2)
          res.body[0].should.be.a("object")
          res.body[1].should.be.a("object")
          done()
        })
    })

  })

  describe("GET /concepts/narrower", () => {

    it("should GET three children", done => {
      chai.request.execute(app)
        .get("/concepts/narrower")
        .query({
          uri: "http://dewey.info/class/6/e23/",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("3")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(3)
          done()
        })
    })

  })

  describe("GET /concepts/ancestors", () => {

    it("should GET correct results when using properties=narrower", done => {
      chai.request.execute(app)
        .get("/concepts/ancestors")
        .query({
          uri: "http://dewey.info/class/60/e23/",
          properties: "narrower",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(1)
          res.body[0].narrower.should.be.a("array")
          res.body[0].narrower.length.should.be.eql(3)
          done()
        })
    })

  })

  describe("GET /concepts/suggest", () => {

    it("should GET no results without search", done => {
      chai.request.execute(app)
        .get("/concepts/suggest")
        .end((err, res) => {
          res.should.have.status(200)
          assert.deepEqual(res.body, ["",[],[],[]])
          done()
        })
    })

    it("should GET correct results for notation", done => {
      chai.request.execute(app)
        .get("/concepts/suggest")
        .query({
          search: "60",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(4) // OpenSearch Suggest Format
          res.body[0].should.be.a("string")
          res.body[1].should.be.a("array")
          res.body[1].length.should.be.eql(1)
          // By default, the English label is used
          res.body[1][0].should.be.eql("60 Technology")
          res.body[3].should.be.a("array")
          res.body[3].length.should.be.eql(1)
          res.body[3][0].should.be.eql("http://dewey.info/class/60/e23/")
          done()
        })
    })

    it("should GET correct results for notation with language", done => {
      chai.request.execute(app)
        .get("/concepts/suggest")
        .query({
          search: "60",
          language: "de,en",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.body.should.be.a("array")
          res.body.length.should.be.eql(4) // OpenSearch Suggest Format
          res.body[0].should.be.a("string")
          res.body[1].should.be.a("array")
          res.body[1].length.should.be.eql(1)
          res.body[1][0].should.be.eql("60 Technik")
          res.body[3].should.be.a("array")
          res.body[3].length.should.be.eql(1)
          res.body[3][0].should.be.eql("http://dewey.info/class/60/e23/")
          done()
        })
    })

    it("should GET correct results for term", done => {
      chai.request.execute(app)
        .get("/concepts/suggest")
        .query({
          search: "techn",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("2")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(4) // OpenSearch Suggest Format
          res.body[0].should.be.a("string")
          res.body[1].should.be.a("array")
          res.body[1].length.should.be.eql(2)
          res.body[3].should.be.a("array")
          res.body[3].length.should.be.eql(2)
          done()
        })
    })


    it("should GET correct results for term with voc parameter", done => {
      chai.request.execute(app)
        .get("/concepts/suggest")
        .query({
          search: "techn",
          voc: "http://dewey.info/scheme/edition/e23/",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("2")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(4) // OpenSearch Suggest Format
          res.body[0].should.be.a("string")
          res.body[1].should.be.a("array")
          res.body[1].length.should.be.eql(2)
          res.body[3].should.be.a("array")
          res.body[3].length.should.be.eql(2)
          done()
        })
    })

  })

  describe("GET /concepts/search", () => {

    it("should GET correct results for notation", done => {
      chai.request.execute(app)
        .get("/concepts/search")
        .query({
          search: "60",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(1)
          res.body[0].prefLabel.de.should.be.eql("Technik")
          res.body[0].uri.should.be.eql("http://dewey.info/class/60/e23/")
          done()
        })
    })

    it("should GET correct results for term", done => {
      chai.request.execute(app)
        .get("/concepts/search")
        .query({
          search: "techn",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("2")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(2)
          done()
        })
    })

  })

  describe("/annotations", () => {

    it("should GET zero annotations", done => {
      chai.request.execute(app)
        .get("/annotations")
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("0")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(0)
          done()
        })
    })

    let annotation = {
      target: { id: "http://dewey.info/class/60/e23/" },
      motivation: "assessing",
      bodyValue: "+1",
    }

    it("should POST a annotation", done => {
      chai.request.execute(app)
        .post("/annotations")
        .set("Authorization", `Bearer ${token}`)
        .send(annotation)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.should.be.a("object")
          res.body.id.should.be.a("string")
          // Save id for later use
          annotation.id = res.body.id
          res.body.creator.should.be.eql({ id: user.uri, name: user.name }) // Creator gets decoded from base64
          ;(res.body.target?.id || res.body.target).should.be.eql(annotation.target.id)
          res.body.motivation.should.be.eql(annotation.motivation)
          res.body.bodyValue.should.be.eql(annotation.bodyValue)
          done()
        })
    })

    it("should be able to retrieve annotation via GET /data", async () => {
      const res = await chai.request.execute(app)
        .get("/data")
        .query({
          uri: annotation.id,
        })
      assert.ok(res.body?.[0])
      for (const prop of ["id", "target", "motivation", "bodyValue"]) {
        assert.deepStrictEqual(res.body[0][prop], annotation[prop])
      }
    })

    it("should not POST an invalid annotation", done => {
      chai.request.execute(app)
        .post("/annotations")
        .set("Authorization", `Bearer ${token}`)
        .send(Object.assign({}, annotation, { target: 0 }))
        .end((err, res) => {
          res.should.have.status(422)
          done()
        })
    })

    it("should GET one annotations", done => {
      chai.request.execute(app)
        .get("/annotations")
        .end((err, res) => {
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("1")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(1)
          res.body[0].id.should.be.eql(annotation.id)
          res.body[0]["@context"].should.be.eql("http://www.w3.org/ns/anno.jsonld")
          res.body[0].type.should.be.eql("Annotation")
          done()
        })
    })

    it("should GET an annotation by id", done => {
      let _id = annotation.id.substring(annotation.id.lastIndexOf("/") + 1)
      chai.request.execute(app)
        .get("/annotations/" + _id)
        .end((err, res) => {
          res.should.have.status(200)
          res.body.should.be.a("object")
          res.body.id.should.be.eql(annotation.id)
          res.body["@context"].should.be.eql("http://www.w3.org/ns/anno.jsonld")
          res.body.type.should.be.eql("Annotation")
          done()
        })
    })

    it("should not PATCH an annoation unauthorized (1)", done => {
      let _id = annotation.id.substring(annotation.id.lastIndexOf("/") + 1)
      let patch = {
        bodyValue: "-1",
      }
      chai.request.execute(app)
        .patch("/annotations/" + _id)
        .send(patch)
        .end((err, res) => {
          res.should.have.status(403)
          done()
        })
    })

    it("should not PATCH an annoation unauthorized (2)", done => {
      let _id = annotation.id.substring(annotation.id.lastIndexOf("/") + 1)
      let patch = {
        bodyValue: "-1",
      }
      chai.request.execute(app)
        .patch("/annotations/" + _id)
        .set("Authorization", `Bearer ${tokenWithModerating}`)
        .send(patch)
        .end((err, res) => {
          res.should.have.status(403)
          done()
        })
    })

    it("should not PATCH an annoation that doesn't exist", done => {
      let patch = {
        bodyValue: "-1",
      }
      chai.request.execute(app)
        .patch("/annotations/abcdef")
        .set("Authorization", `Bearer ${token}`)
        .send(patch)
        .end((err, res) => {
          res.should.have.status(404)
          done()
        })
    })

    it("should PATCH an annoation", done => {
      let _id = annotation.id.substring(annotation.id.lastIndexOf("/") + 1)
      let patch = {
        bodyValue: "-1",
      }
      chai.request.execute(app)
        .patch("/annotations/" + _id)
        .set("Authorization", `Bearer ${token}`)
        .send(patch)
        .end((err, res) => {
          res.should.have.status(200)
          res.body.should.be.a("object")
          res.body.id.should.be.eql(annotation.id)
          res.body.bodyValue.should.not.be.eql(annotation.bodyValue)
          res.body.bodyValue.should.be.eql(patch.bodyValue)
          res.body["@context"].should.be.eql("http://www.w3.org/ns/anno.jsonld")
          res.body.type.should.be.eql("Annotation")
          done()
        })
    })

    it("should PUT an annotation", done => {
      let _id = annotation.id.substring(annotation.id.lastIndexOf("/") + 1)
      let annotation2 = structuredClone(annotation)
      annotation2.motivation = "commenting"
      annotation2.bodyValue = "hello"
      chai.request.execute(app)
        .put("/annotations/" + _id)
        .set("Authorization", `Bearer ${token}`)
        .send(annotation2)
        .end((err, res) => {
          res.should.have.status(200)
          res.body.should.be.a("object")
          res.body.id.should.be.eql(annotation.id)
          res.body.motivation.should.not.be.eql(annotation.motivation)
          res.body.motivation.should.be.eql(annotation2.motivation)
          res.body.bodyValue.should.not.be.eql(annotation.bodyValue)
          res.body.bodyValue.should.be.eql(annotation2.bodyValue)
          res.body["@context"].should.be.eql("http://www.w3.org/ns/anno.jsonld")
          res.body.type.should.be.eql("Annotation")
          done()
        })
    })

    it("should GET the annotated concept including annotations with prefix syntax", done => {
      chai.request.execute(app)
        .get("/concepts")
        .query({
          uri: annotation.target.id,
          properties: "+annotations",
        })
        .end((err, res) => {
          res.should.have.status(200)
          res.body.should.be.a("array")
          res.body.length.should.be.eql(1)
          res.body[0].annotations.should.be.a("array")
          res.body[0].annotations[0].id.should.be.eql(annotation.id)
          res.body[0].annotations[0]["@context"].should.be.eql("http://www.w3.org/ns/anno.jsonld")
          res.body[0].annotations[0].type.should.be.eql("Annotation")
          done()
        })
    })

    it("should DELETE an annotation", done => {
      let _id = annotation.id.substring(annotation.id.lastIndexOf("/") + 1)
      chai.request.execute(app)
        .delete("/annotations/" + _id)
        .set("Authorization", `Bearer ${token}`)
        .end((err, res) => {
          res.should.have.status(204)
          done()
        })
    })

    it("should bulk POST annotations properly", done => {
      const annotationToBeUpdated = {
        target: "urn:test:blubb",
        motivation: "assessing",
        bodyValue: "+1",
      }
      const update = { bodyValue: "-1" }
      const bulkAnnotations = [
        // Two empty annotations that are still valid
        {},
        {},
        // One invalid annoation that should be ignored
        {
          target: "test", // target needs to be a URI
        },
      ]
      // 1. Post normal annotation
      chai.request.execute(app)
        .post("/annotations")
        .set("Authorization", `Bearer ${token}`)
        .send(annotationToBeUpdated)
        .end((error, res) => {
          res.should.have.status(201)
          res.body.should.be.an("object")
          res.body.id.should.be.a("string")
          assert.notEqual(res.body.bodyValue, update.bodyValue)
          annotationToBeUpdated.id = res.body.id
          let _id = res.body.id.substring(res.body.id.lastIndexOf("/") + 1)
          // Add update to bulk annotations
          bulkAnnotations.push(Object.assign({}, annotationToBeUpdated, update))
          // 2. Post bulk annoations
          chai.request.execute(app)
            .post("/annotations")
            .query({ bulk: true })
            .set("Authorization", `Bearer ${token}`)
            .send(bulkAnnotations)
            .end((error, res) => {
              assert.equal(error, null)
              res.should.have.status(201)
              res.body.should.be.an("array")
              assert.equal(res.body.length, bulkAnnotations.length - 1)
              // 3. Check updated annotation
              chai.request.execute(app)
                .get(`/annotations/${_id}`)
                .end((error, res) => {
                  assert.equal(error, null)
                  res.should.have.status(200)
                  res.body.should.be.an("object")
                  assert.equal(res.body.bodyValue, update.bodyValue)
                  done()
                })
            })
        })
    })

    const annotationModerating = {
      target: "http://dewey.info/class/60/e23/",
      motivation: "moderating",
    }

    it("should not POST an annotation with type moderating for user", done => {
      chai.request.execute(app)
        .post("/annotations")
        .set("Authorization", `Bearer ${token}`)
        .send(annotationModerating)
        .end((err, res) => {
          res.should.have.status(403)
          res.body.should.be.an("object")
          res.body.error.should.be.eql("ForbiddenAccessError")
          done()
        })
    })

    it("should POST an annotation with type moderating for userWithModerating", done => {
      chai.request.execute(app)
        .post("/annotations")
        .set("Authorization", `Bearer ${tokenWithModerating}`)
        .send(annotationModerating)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.should.be.a("object")
          res.body.id.should.be.a("string")
          res.body.creator.should.be.eql({ id: userWithModerating.uri, name: userWithModerating.name }) // Creator gets decoded from base64
          ;(res.body.target?.id || res.body.target).should.be.eql(annotationModerating.target)
          res.body.motivation.should.be.eql(annotationModerating.motivation)
          done()
        })
    })

  })

  describe("GET /registries", () => {
    it("should GET an empty array", (done) => {
      chai.request.execute(app)
        .get("/registries")
        .end((err, res) => {
          if (err) {
            return done(err)
          }
          res.should.have.status(200)
          res.should.have.header("Link")
          res.should.have.header("X-Total-Count")
          res.headers["x-total-count"].should.be.eql("0")
          res.body.should.be.a("array")
          res.body.length.should.be.eql(0)
          done()
        })
    })

    describe("POST /registries", () => {
      before(async function () {
        this.timeout(15000)
        await promisify(cpexec)(
          "NODE_ENV=test ./bin/import.js --indexes && NODE_ENV=test ./bin/import.js registry ./test/registries/registries.ndjson",
        )
      })

      it("should GET registries after import", (done) => {
        chai.request.execute(app)
          .get("/registries")
          .end((err, res) => {
            if (err) {
              return done(err)
            }
            res.should.have.status(200)
            res.should.have.header("Link")
            res.should.have.header("X-Total-Count")
            res.body.should.be.a("array")
            res.body.length.should.be.above(0)
            parseInt(res.headers["x-total-count"]).should.be.above(0)
            done()
          })
      })

      describe("GET /registries/suggest", () => {

        it("should GET correct results for notation", done => {
          chai.request.execute(app)
            .get("/registries/suggest")
            .query({ search: "ERMS" })
            .end((err, res) => {
              res.should.have.status(200)
              res.should.have.header("Link")
              res.should.have.header("X-Total-Count")
              res.headers["x-total-count"].should.be.eql("1")
              res.body.should.be.a("array")
              res.body.length.should.be.eql(4) // OpenSearch Suggest Format
              res.body[0].should.be.a("string")
              res.body[1].should.be.a("array")
              res.body[1].length.should.be.eql(1)
              done()
            })
        })
      })
    })

    describe("PATCH /registries", () => {
      it("should PATCH a registry", done => {
        const change = { scopeNote: { en: ["Test 2"] } }
        chai.request.execute(app)
          .patch("/registries?uri=http://example.org/registry/1")
          .send(change)
          .end((err, res) => {
            assert.equal(res.status, 200)
            assert.deepStrictEqual(res.body.scopeNote, change.scopeNote)
            done()
          })
      })
    })

  })

  describe("/POST registries", () => {
    const baseRegistry = {
      uri: "http://example.org/registry/membership-base",
      notation: ["MEMBERSHIP-BASE"],
      prefLabel: { en: "Membership Base Registry" },
      type: ["http://www.w3.org/ns/dcat#Catalog"],
      concordances: [],
      schemes: [],
    }

    const defaultRegistriesConfig = {
      mixedTypes: false,
      types: {
        ...structuredClone(config.registries.types),
        concordances: {
          ...structuredClone(config.registries.types.concordances),
          uriRequired: true,
          mustExist: false,
          skipInvalid: false,
        },
      },
    }

    before(async function () {
      this.timeout(15000)
      await promisify(cpexec)(
        "NODE_ENV=test ./bin/import.js concordances ./test/concordances/concordances.ndjson",
      )
    })

    beforeEach(() => {
      config.registries.mixedTypes = true
      config.registries.types = structuredClone(defaultRegistriesConfig.types)
    })

    after(() => {
      config.registries.mixedTypes = true
      config.registries.types = defaultRegistriesConfig.types
    })


    it("should accept missing concordance uri (uriRequired=false)", done => {
      config.registries.types.concordances.uriRequired = false

      const uri = "http://example.org/registry/a"
      const concordances = [{}]
      const registry = { uri, concordances }

      chai.request.execute(app)
        .post("/registries")
        .set("Authorization", `Bearer ${token}`)
        .send([registry])
        .end((err, res) => {
          res.should.have.status(201)
          res.body[0].uri.should.equal(uri)
          res.body[0].concordances.should.eql(concordances)
          done()
        })
    })

    it("should filter out member with missing uri (skipInvalid=true)", done => {
      config.registries.types.concordances.uriRequired = true
      config.registries.types.concordances.skipInvalid = true

      const uri = "http://example.org/registry/b"
      const concordances = [{},{uri:"some:uri"}]
      const registry = { uri, concordances }

      chai.request.execute(app)
        .post("/registries")
        .set("Authorization", `Bearer ${token}`)
        .send([registry])
        .end((err, res) => {
          res.should.have.status(201)
          res.body[0].uri.should.equal(uri)
          res.body[0].concordances.should.eql([{uri:"some:uri"}])
          done()
        })
    })

    it("should given an error on member with missing uri (skipInvalid=false)", done => {
      config.registries.types.concordances.skipInvalid = false

      const uri = "http://example.org/registry/c"
      const registry = { uri, concordances: [ {} ] }

      chai.request.execute(app)
        .post("/registries")
        .set("Authorization", `Bearer ${token}`)
        .send(registry)
        .end((err, res) => {
          res.should.have.status(422)
          done()
        })
    })

    it("should filter out non-existing member (mustExist=true, skipInvalid=true)", done => {
      config.registries.types.concordances.mustExist = true
      config.registries.types.concordances.skipInvalid = true

      const uri = "http://example.org/registry/c"
      const knownUri = "http://coli-conc.gbv.de/concordances/ddc_rvk_medizin"
      const concordances = [ {uri:"some:uri"}, {uri:knownUri} ]
      const registry = { uri, concordances }

      chai.request.execute(app)
        .post("/registries")
        .set("Authorization", `Bearer ${token}`)
        .send(registry)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.uri.should.equal(uri)
          res.body.concordances.should.eql([{uri:knownUri}])
          done()
        })
    })

    it("should reject registry with mixed membership types when mixedTypes=false", (done) => {
      config.registries.types.concordances.mustExist = false
      config.registries.mixedTypes = false

      const registry = structuredClone(baseRegistry)
      registry.uri = "http://example.org/registry/membership-mixed-types"
      registry.concordances = [{ uri: "http://example.org/concordance/1" }]
      registry.schemes = [{ uri: "http://example.org/scheme/1" }]

      chai.request.execute(app)
        .post("/registries")
        .set("Authorization", `Bearer ${token}`)
        .send(registry)
        .end((err, res) => {
          res.should.have.status(422)
          res.body.error.should.be.eql("InvalidBodyError")
          done()
        })
    })

    it("should allow mixed membership types (mixedTypes=true)", done => {
      config.registries.mixedTypes = true

      const registry = structuredClone(baseRegistry)
      registry.uri = "http://example.org/registry/membership-mixed-types-allowed"
      registry.concordances = [{ uri: "http://example.org/concordance/2" }]
      registry.schemes = [{ uri: "http://example.org/scheme/2" }]

      chai.request.execute(app)
        .post("/registries")
        .set("Authorization", `Bearer ${token}`)
        .send(registry)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.should.be.an("object")
          res.body.uri.should.be.eql(registry.uri)
          done()
        })
    })

    it("should skip invalid registry object in bulk upload", done => {
      const items = [
        { uri: "http://example.org/registry/1" },
        { uri: 42 },
        { uri: "http://example.org/registry/2" },
      ]
      chai.request.execute(app)
        .post("/registries")
        .query({ bulk: true })
        .set("Authorization", `Bearer ${token}`)
        .send(items)
        .end((err, res) => {
          res.should.have.status(201)
          res.body.should.be.an("array")
          assert.equal(res.body.length, 2)
          done()
        })
    })

  })

  describe("DELETE /concepts", () => {

    const concept = {
      uri: "http://example.org/42",
    }

    it("should disallow with wrong identity", done => {
      chai.request.execute(app)
        .delete("/concepts")
        .set("Authorization", `Bearer ${token}`)
        .query(concept)
        .end((err, res) => {
          assert.equal(res.status, 403)
          done()
        })
    })

    it("should allow with identity in group", done => {
      chai.request.execute(app)
        .delete("/concepts")
        .set("Authorization", `Bearer ${tokenWithGroup}`)
        .query(concept)
        .end((err, res) => {
          // TODO: use another concept that exist
          assert.equal(res.status, 404)
          done()
        })
    })

  })

})
