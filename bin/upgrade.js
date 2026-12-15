#!/usr/bin/env node

import { Upgrader } from "../utils/version.js"
import config from "../config/index.js"

import { Database } from "../src/database.js"
const db = new Database(config)
const upgrader = new Upgrader(config, db)

await (async () => {
  await db.connect({ upgrade: false })
  const meta = await db.model("meta").findOne()
  console.log()
  console.log(`Checking for updates of model version ${meta.version}.`)
  const list = upgrader.getUpgrades(meta.version, { forceLatest: process.argv.includes("-f") || process.argv.includes("--force-latest") })
  if (list.length) {
    try {
      await upgrader.performUpgrades(list, meta)
    } catch (error) {
      console.error("Error:", error)
      console.error("aborting...")
    }
  } else {
    console.log("No upgrades necessary.")
  }
  db.disconnect()
})()
