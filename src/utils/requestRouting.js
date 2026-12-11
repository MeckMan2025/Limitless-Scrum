import { notify } from '../lib/notify'

// Route a freshly submitted request to the people who review that kind of
// request: money asks go to Finance, everything else to the leads. The server
// reads the request and works out who that is (server/notify.js
// request_submitted), so this only names it.
export function notifyRequestReviewers(request) {
  if (request?.id) notify('request_submitted', request.id)
}
