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

import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import { state } from '../state.js'

// Each worker keeps the same pages from compilation through the final write.
// A failed worker must reject the current stage even if it exits between messages.
const startWorker = (workerData) => {
	const worker = new Worker(new URL('./entry-build-worker.js', import.meta.url), {
		argv: process.argv.slice(2),
		workerData
	})
	let pending
	let failure
	const fail = (error) => {
		failure ??= error
		pending?.reject(failure)
		pending = null
	}
	worker.on('error', fail)
	worker.on('exit', code => fail(new Error(`Build worker exited early (code ${code})`)))
	worker.on('message', message => {
		if (!pending || message.stage !== pending.stage) return
		try {
			switch (message.type) {
				case 'progress':
					pending.onProgress?.()
					break
				case 'result':
					pending.onResult?.(message)
					break
				case 'done':
					pending.resolve(message.updates)
					pending = null
					break
			}
		} catch (error) {
			fail(error)
		}
	})
	return {
		run: (stage, data, onProgress, onResult) => new Promise((resolve, reject) => {
			if (failure) return reject(failure)
			pending = { stage, resolve, reject, onProgress, onResult }
			worker.postMessage({ stage, ...data })
		}),
		close: () => worker.terminate()
	}
}

export const createBuildWorkers = (pagesContext, command = 'build') => {
	const { pagesAll: pages, excludedRoutes, excludedDirs, htmlByRoute } = pagesContext
	const requested = state.WORKER_JOBS || Math.max(1, Math.round(Math.log(pages.length)))
	const count = Math.min(requested, availableParallelism(), pages.length)
	const workers = []
	const close = () => Promise.all(workers.map(worker => worker.close()))
	const run = (stage, data, onProgress, onResult) =>
		Promise.all(workers.map(worker => worker.run(stage, data, onProgress, onResult)))
	return {
		async compile(onProgress) {
			const assignments = Array.from({ length: count }, () => [])
			for (let id = 0; id < pages.length; id++) assignments[id % count].push(id)
			for (const ids of assignments) {
				workers.push(startWorker({
					mode: state.CURRENT_MODE,
					command,
					ids,
					writeConcurrency: Math.max(1, Math.floor(32 / count))
				}))
			}
			await run('setPages', { pages, excludedRoutes, excludedDirs, htmlByRoute })
			const updates = await run('compile', {}, onProgress)
			return updates.flat()
		},
		async render(updates, { htmlStageDir, feedPaths, onProgress, onResult }) {
			await run('sync', { updates })
			await run('render', { htmlStageDir, feedPaths }, onProgress, onResult)
		},
		rewrite: (resources, onProgress) => run('rewrite', { resources }, onProgress),
		close
	}
}
