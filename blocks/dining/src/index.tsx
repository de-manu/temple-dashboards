import "@notionhq/custom-blocks/nds.css"
import "../../shared/theme.css"
import "./style.css"
import { NotionCustomBlock } from "@notionhq/custom-blocks/react"
import { createRoot } from "react-dom/client"
import { App } from "./App"

const root = document.getElementById("root")
if (!root) throw new Error("The root element is missing.")
createRoot(root).render(
  <NotionCustomBlock errorFallback={(e: Error) => <p role="alert">The dining room menu could not start: {e.message}</p>}>
    <App />
  </NotionCustomBlock>,
)
