/* Copyright Yukino Song, SudoMaker Ltd.
 *
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 * 	http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { Console } from 'node:console'
import { cli, state } from './state.js'

// Reserve stdout for the report, including while site config and plugins load.
if (cli.command === 'check' && cli.argv.json) globalThis.console = new Console(process.stderr)

// Resolve project dependencies, worker paths and deployment tools from the
// same directory as a direct invocation inside the site.
if (state.PROJECT_ROOT !== process.cwd()) process.chdir(state.PROJECT_ROOT)
await import('./register-loader.js')
await import('./main.js')
