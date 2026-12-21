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

// Only a published article can select the shell. Never serve a matching
// payload itself for a document request, even at an explicit .html URL.
export function serverConfig(hosting, { base, navigation }) {
	const app = navigation === 'app'
	const shell = base + 'index.html'

	if (hosting === 'nginx') {
		const fallback = app ? `
location @methanol {
	set $methanol_article $request_filename.html.bin;
	if ($uri ~ [.]html$) { set $methanol_article $request_filename.bin; }
	if (-f $methanol_article) { rewrite ^ ${shell} last; }
	if (-f $request_filename/index.html.bin) { rewrite ^ ${shell} last; }
	return 404;
}
` : ''
		return {
			name: 'nginx.conf',
			content: `location ${base} {
	try_files $uri $uri.html $uri/index.html ${app ? '@methanol' : '=404'};
}
${fallback}`
		}
	}

	if (hosting === 'caddy') {
		const rules = app ? `@document {
		not path */
		file {path} {path}.html
	}
	@index file {path}/index.html
	@htmlArticle {
		path *.html
		file {path}.bin
	}
	@article file {path}.html.bin {path}/index.html.bin
	rewrite @document {file_match.relative}
	rewrite @index {file_match.relative}
	rewrite @htmlArticle ${shell}
	rewrite @article ${shell}` : 'try_files {path} {path}.html {path}/index.html =404'
		return {
			name: 'Caddyfile',
			content: `handle ${base}* {
	${rules}
	file_server
}
`
		}
	}

	if (hosting === 'apache') {
		const fallback = app ? `
RewriteCond %{REQUEST_FILENAME}.bin -f
RewriteRule [.]html$ index.html [END]

RewriteCond %{REQUEST_FILENAME}.html.bin -f [OR]
RewriteCond %{REQUEST_FILENAME}/index.html.bin -f
RewriteRule ^ index.html [END]
` : ''
		return {
			name: '.htaccess',
			content: `RewriteEngine On
RewriteBase ${base}

RewriteCond %{REQUEST_FILENAME} -f
RewriteRule ^ - [END]

RewriteCond %{REQUEST_FILENAME}.html -f
RewriteRule ^(.+)$ $1.html [END]

RewriteCond %{REQUEST_FILENAME}/index.html -f
RewriteRule ^(.+?)/?$ $1/index.html [END]
${fallback}`
		}
	}
}
