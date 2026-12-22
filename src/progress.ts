import { Rpc } from "@opencode/plugin/rpc"

const stages = ["packaging", "uploading", "building", "ready", "failed"] as const

export type Progress = {
  id: string
  sessionID: string
  title: string
  stage: typeof stages[number]
  url?: string
}

export const VolcanoEvents = Rpc.define({
  id: "volcanoArtifacts",
  methods: {},
  events: {
    progress: {
      schema: {
        type: "object",
        properties: {
          id: { type: "string" },
          sessionID: { type: "string" },
          title: { type: "string" },
          stage: { type: "string", enum: [...stages] },
          url: { type: "string" },
        },
        required: ["id", "sessionID", "title", "stage"],
        additionalProperties: false,
      },
    },
  },
})
