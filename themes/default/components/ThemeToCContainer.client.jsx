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

import { signal, useEffect } from 'refui'

export default function (props, ...children) {
	const list = signal()

	useEffect(() => {
		if (!list.value) return
		const sections = Array.from(list.value.querySelectorAll('a'), (link) => ({
			link,
			heading: document.getElementById(link.getAttribute('href').slice(1))
		})).filter(({ heading }) => heading)
		if (!sections.length) return

		const panel = list.value.closest('nav')
		const header = document.querySelector('.site-header')
		let current
		let first = -1
		let last = -1
		let frame
		const update = () => {
			frame = null
			// Each section continues until the next heading, even when its
			// own heading has scrolled behind the toolbar.
			const threshold = header.offsetHeight + 24
			let start = 0
			let end = 0
			for (let i = 0; i < sections.length; i++) {
				const top = sections[i].heading.getBoundingClientRect().top
				if (top >= window.innerHeight) break
				if (top <= threshold) start = i
				end = i
			}
			const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1
			const link = sections[atEnd ? end : start].link
			if (current !== link) {
				current?.removeAttribute('aria-current')
				current = link
				current.setAttribute('aria-current', 'location')
			}
			if (first === start && last === end) return
			first = start
			last = end
			reveal()
			sections.forEach(({ link }, i) => link.classList.toggle('active', i >= start && i <= end))
		}
		const reveal = () => {
			if (first < 0 || !panel.clientHeight) return
			const bounds = panel.getBoundingClientRect()
			const track = list.value.getBoundingClientRect()
			const top = sections[first].link.getBoundingClientRect().top
			const bottom = sections[last].link.getBoundingClientRect().bottom
			const inset = 16
			let target = panel.scrollTop
			if (first === 0) {
				target = 0
			} else if (top < bounds.top + inset || bottom - top > bounds.height - 2 * inset) {
				target += top - bounds.top - inset
			} else if (bottom > bounds.bottom - inset) {
				target += bottom - bounds.bottom + inset
			}

			// List-relative edges stay aligned while the panel itself scrolls.
			list.value.style.setProperty('--toc-top', `${top - track.top}px`)
			list.value.style.setProperty('--toc-bottom', `${track.bottom - bottom}px`)
			// Retarget an in-flight smooth scroll even if the new range is already visible.
			panel.scrollTop = target
		}
		const schedule = () => {
			frame ??= requestAnimationFrame(update)
		}
		const observer = new ResizeObserver(schedule)
		observer.observe(document.body)
		const layout = new ResizeObserver(reveal)
		layout.observe(list.value)
		layout.observe(panel)
		window.addEventListener('scroll', schedule, { passive: true })
		window.addEventListener('resize', schedule)
		schedule()
		return () => {
			layout.disconnect()
			window.removeEventListener('scroll', schedule)
			window.removeEventListener('resize', schedule)
			observer.disconnect()
			cancelAnimationFrame(frame)
		}
	})

	return (
		<div class="toc">
			<ul $ref={list}>{...children}</ul>
		</div>
	)
}
