/** Reads a streamed completion, calling `onText` with everything received so far. */
export async function readStream(response: Response, onText: (text: string) => void): Promise<{ finish: string; content: string }> {
  const reader = response.body?.getReader()
  if (!reader) return { finish: 'missing', content: '' }
  const decoder = new TextDecoder()
  let pending = ''
  let content = ''
  let finish = 'missing'
  const read = (line: string) => {
    if (!line.startsWith('data:')) return
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') return
    try {
      const choice = (JSON.parse(data) as { choices?: Array<{ finish_reason?: string | null; delta?: { content?: string } }> }).choices?.[0]
      if (typeof choice?.delta?.content === 'string' && choice.delta.content) { content += choice.delta.content; onText(content) }
      if (choice?.finish_reason) finish = choice.finish_reason
    } catch { /* A keep-alive or a partial line; the next one carries on. */ }
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    pending += decoder.decode(value, { stream: true })
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) read(line.trim())
  }
  read(pending.trim())
  return { finish, content }
}
