# 2.8.0

- Change PATCH /mapping to set modification date also if only partOf is set
- Extend OpenAPI specification
- Extend query parameter with special keywords 'any' and 'none' (#327)
- Remove GET /validate
- Refactor database connection
- Enforce type field of concordances

# 2.7.3

- Update sssom-js for more liberal parsing
- Fix bug #320 (duplicated distributions)
- Internal refactoring

# 2.7.2

- Fix and document download parameter (#110)

# 2.7.1

- Add basic OpenAPI Specification document

# 2.7.0

- Change `/checkAuth` endpoint to return all rights if no type or action was specified

# 2.6.0

- Update dependencies
- Support configuring a public login server instance in auth
- Omit records when limit=0

# 2.5.3

- Add `versionOf` and more common JSKOS query parameters.
- Remove search by publisher label; `publisher` now filters by URI.
- Fix `/mappings/apply` with `toScheme`, so only mappings matching the input concept/body are applied.
- Return an empty result instead of a backend error for unknown concepts during mapping inference.
- Update dependencies and remove duplicated service code.

# 2.5.2

- Add GET /mappings/apply (#282)
- Ignore empty database on reset script (#284)
- Return all concepts at GET /concepts (#285)

# 2.5.1

- Fix total number of concepts for empty concept query (#269)
- Update jskos-validate to allow field `basedOn`

# 2.5.0

- Support uploading mappings in SSSOM/TSV format (#260)
- Add endpoint `POST /mappings/apply` to apply mappings (#270)
- Rename `extra` management script runner to `script`
- Remove support of environment configuration files (`config.{development,production}.json`), set `CONFIG_FILE` instead!
- Don't write config file if not existing or missing key `namespace`, please generate by hand!
- Use status code 201 only when data has been created
- Make `search` in `/suggest` optional (#255)

## 2.4.2

- Malformed configuration of JWT key/algorithm will now prevent server from starting
- Add `download` parameter for annotations
- Allow PATCH for registries (#257)
- Support `identityGroups` also for `crossUser`

## 2.4.1

- Fix bug on `POST /voc`
- Extend `/checkAuth` endpoint to return user data
- Deprecate configuration field `closedWorldAssumption`
- Fix empty search in suggest endpoints

## 2.4.0

- update to JSKOS specification 0.7.1
- extend documentation

- support new item type: registry (#204)
- add import script option --nobulk
- increase API version to 2.2

- don't ignore missing config files
- change configuration of changes API (**breaking change**)
- introduce configuration field: identityGroups

- refactor to allow use as module (not completed yet)
- increase requried node version to 22
- allow to calculate code coverage

More release notes can be found at <https://github.com/gbv/jskos-server/releases>
