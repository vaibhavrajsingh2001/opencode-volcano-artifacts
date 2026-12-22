const projects = "https://api.volcano.dev/projects"
export const projectName = "opencode-artifacts"

export function validProjectId(value: unknown): value is string {
  return typeof value === "string" && /^(?!p[kt]-)[a-zA-Z0-9_-]+$/.test(value)
}

export async function chooseProject(
  credential: string,
  confirmCreation: () => Promise<boolean>,
  request: typeof fetch = fetch,
): Promise<string | undefined> {
  async function api(endpoint: string, body?: object) {
    const response = await request(endpoint, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${credential}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
      redirect: "error",
    })
    if ([401, 403].includes(response.status)) {
      throw new Error("Volcano could not access your projects. Sign in again with `volcano login`.")
    }
    if (!response.ok) throw new Error(`Volcano project ${body ? "creation" : "lookup"} failed (${response.status}).`)
    return response.json()
  }

  const matches: unknown[] = []
  let page = 1
  while (true) {
    const result = await api(`${projects}?search=${projectName}&limit=100&page=${page++}`)
    if (!Array.isArray(result.data)) throw new Error("Volcano returned an unexpected project list.")
    for (const project of result.data) {
      if (project.name === projectName) matches.push(project.id)
    }
    if (!result.has_more) break
  }
  if (matches.length > 1) {
    throw new Error(`Multiple projects are named ${projectName}. Rename the duplicates or set VOLCANO_PROJECT_ID.`)
  }
  if (!matches.length && !await confirmCreation()) return
  const id = matches.length ? matches[0] : (await api(projects, { name: projectName, all_regions: true })).id
  if (!validProjectId(id)) throw new Error("Volcano did not return a valid project identifier.")
  return id
}
