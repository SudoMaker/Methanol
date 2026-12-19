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

import { articleFile } from '../base.js'

const rules = __METHANOL_APP_RULES__
const directories = new Set(rules?.directories)
const dotted = new Set(rules?.dotted)
const standalone = new Set(rules?.standalone)

export function appArticleFile(pathname) {
	if (standalone.has(pathname)) return
	if (directories.has(pathname)) return pathname + '/index.html'
	const name = pathname.slice(pathname.lastIndexOf('/') + 1)
	if (name.includes('.') && !name.endsWith('.html') && !dotted.has(pathname)) return
	const file = articleFile(pathname)
	if (!standalone.has(file)) return file
}
