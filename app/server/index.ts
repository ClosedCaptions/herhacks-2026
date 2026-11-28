import 'dotenv/config'
import express from 'express'

const app = express()
const port = Number(process.env.PORT ?? 8787)

app.use(express.json())

app.get('/api/health', (_request, response) => {
  response.json({ ok: true, service: 'handrehab-api' })
})

app.listen(port, () => {
  console.log(`HandRehab API listening on http://localhost:${port}`)
})
