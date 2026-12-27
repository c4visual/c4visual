/** How the editor draws a picture and an entry of a task list: the two parts that are more than their text. */
import type { DocumentPicture } from "@c4visual/api-contract";
import { pictureUrl } from "@c4visual/api-contract";
import type { Node } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import {
  NO_PICTURE_LOOK,
  PICTURE_LOOK,
  TASK_BOX_LOOK,
  TASK_LINE_LOOK,
} from "../documents/document-look";

/** The words the views need, in the language of the page. */
export interface ViewTexts {
  readonly missing: string;
  readonly removed: string;
  readonly noDescription: string;
  readonly done: string;
}

/** An entry of a list; with a box when it is one of a task list. */
export function listItemView(texts: ViewTexts) {
  return (first: Node, view: EditorView, getPos: () => number | undefined): NodeView => {
    const dom = document.createElement("li");
    const content = document.createElement("div");
    content.dataset.entry = "";
    let node = first;
    const isTask = first.attrs.checked !== null;
    const box = document.createElement("input");
    const draw = () => {
      if (!isTask) return;
      box.checked = node.attrs.checked;
      dom.dataset.checked = String(node.attrs.checked);
    };
    if (isTask) {
      const line = document.createElement("div");
      line.className = TASK_LINE_LOOK;
      box.type = "checkbox";
      box.className = TASK_BOX_LOOK;
      box.contentEditable = "false";
      box.setAttribute("aria-label", texts.done);
      box.addEventListener("change", () => {
        const pos = getPos();
        if (pos === undefined) return;
        view.dispatch(view.state.tr.setNodeMarkup(pos, null, { checked: box.checked }));
      });
      content.className = "min-w-0 flex-1";
      line.append(box, content);
      dom.append(line);
    } else dom.append(content);
    draw();
    return {
      dom,
      contentDOM: content,
      update(next) {
        if (next.type !== node.type || (next.attrs.checked !== null) !== isTask) return false;
        node = next;
        draw();
        return true;
      },
      stopEvent: (event) => event.target === box,
      ignoreMutation: (mutation) => !content.contains(mutation.target),
    };
  };
}

/** A picture as the page shows it. `known`: what the server said about the pictures the text came with. */
export function pictureView(
  texts: ViewTexts,
  known: ReadonlyMap<string, DocumentPicture>,
  describe: () => void,
) {
  return (node: Node): NodeView => {
    const dom = document.createElement("span");
    dom.className = "inline-block max-w-full rounded-md align-bottom";
    dom.dataset.picture = node.attrs.hash;
    const { hash, alt } = node.attrs as { hash: string; alt: string };
    const picture = known.get(hash);
    const stand = (why: string) => {
      const note = document.createElement("span");
      note.className = NO_PICTURE_LOOK;
      note.textContent = alt === "" ? why : `${why}: ${alt}`;
      dom.replaceChildren(note);
    };
    if (picture !== undefined && picture.state !== "stored") stand(texts[picture.state]);
    else {
      const image = document.createElement("img");
      image.className = PICTURE_LOOK;
      image.alt = alt || texts.noDescription;
      image.draggable = false;
      if (picture?.width !== undefined) image.width = picture.width;
      if (picture?.height !== undefined) image.height = picture.height;
      image.addEventListener("error", () => stand(texts.missing));
      image.src = picture?.url ?? pictureUrl(hash);
      dom.append(image);
      if (alt === "") {
        const note = document.createElement("span");
        note.className = "block text-[13px] text-text-muted leading-5";
        note.textContent = texts.noDescription;
        dom.append(note);
      }
    }
    dom.addEventListener("dblclick", describe);
    return { dom, ignoreMutation: () => true };
  };
}
