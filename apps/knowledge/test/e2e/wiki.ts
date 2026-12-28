/** An invented wiki about an invented system, by path. */
export const WIKI: Readonly<
  Record<string, { readonly type: string; readonly body: string | Buffer } | undefined>
> = {
  "/robots.txt": text("User-agent: *\nDisallow: /help/internal/\n"),
  "/help/": page(
    "Muster-ERP help",
    `<p>This is the help of the invented Muster-ERP. It explains how orders are entered, checked and released, and who does it.</p>
     <ul><li><a href="orders/">Orders</a></li><li><a href="internal/notes">Notes</a></li></ul>`,
  ),
  "/help/orders/": page(
    "Orders",
    `<p>An order starts as a draft. Sales enters the customer, the items and the date, and the system checks the credit limit.</p>
     <p>Read on in <a href="release">Releasing an order</a>.</p><img src="/images/order.png" alt="The order form">`,
  ),
  "/help/orders/release": page(
    "Releasing an order",
    `<p>Only a person with the right <code>ORD-REL</code> releases an order. After that the shop floor sees it, and the items are fixed.</p>
     <script>document.title = "never run"</script>`,
  ),
  "/images/order.png": {
    type: "image/png",
    body: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  },
};

function text(body: string) {
  return { type: "text/plain", body };
}

function page(title: string, body: string) {
  return {
    type: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="en"><head><title>${title}</title><link rel="license" href="https://licence.example.com/open"></head>
      <body><nav><a href="/help/">Start</a></nav><main><h1>${title}</h1>${body}</main></body></html>`,
  };
}
