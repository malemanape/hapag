import { buyerApi, type LiveOrder } from '../api/buyer';
import { errorMessage } from '../api/client';
import { requireRole } from './account-ui';
import { confirmAction } from './confirm-action';
import { run, showError, showSuccess } from './request';
import { phDate } from './form-utils';
import { peso } from '../data/types';

type OrderTab = 'pending' | 'history';
const isPast = (order: LiveOrder) => ['picked-up', 'delivered', 'cancelled'].includes(order.status);
const canReview = (order: LiveOrder) => ['picked-up', 'delivered'].includes(order.status);
const label = (value: string) => value.replace(/[-_]/g, ' ').replace(/^./, (letter) => letter.toUpperCase());

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = cls;
  return node;
}

function action(text: string, callback: () => Promise<void>, extra = '') {
  const button = el('button', text, `btn ${extra}`.trim());
  button.type = 'button';
  button.onclick = () => { void run(button, callback); };
  return button;
}

function orderPhoto(order: LiveOrder) {
  const photo = el('div', '', 'order-photo');
  const fallback = () => { photo.textContent = 'No photo'; };
  if (order.imageUrl && /^https?:\/\//i.test(order.imageUrl)) {
    const image = el('img');
    image.src = order.imageUrl;
    image.alt = order.foodName;
    image.loading = 'lazy';
    image.addEventListener('error', fallback, { once: true });
    photo.append(image);
  } else fallback();
  return photo;
}

async function receipt(order: LiveOrder) {
  const blob = await buyerApi.receipt(order.id);
  const url = URL.createObjectURL(blob);
  const download = el('a');
  download.href = url;
  download.download = `receipt-${order.id}.html`;
  download.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function reviewSection(order: LiveOrder) {
  const section = el('div', '', 'order-review');
  if (order.reviewed) {
    section.append(el('p', 'Review submitted.', 'order-caption'));
    return section;
  }
  const details = el('details');
  details.append(el('summary', 'Write a review'));
  const form = el('form', '', 'order-review-form');
  const stars = el('fieldset', '', 'order-stars');
  stars.append(el('legend', 'Rate your purchase'));
  const choices = el('div', '', 'order-star-row');
  for (let rating = 1; rating <= 5; rating++) {
    const choice = el('label');
    const radio = el('input');
    radio.type = 'radio';
    radio.name = `stars-${order.id}`;
    radio.value = String(rating);
    radio.required = true;
    const accessibleLabel = `${rating} ${rating === 1 ? 'star' : 'stars'}`;
    radio.setAttribute('aria-label', accessibleLabel);
    choice.title = accessibleLabel;
    const star = el('span', '★');
    star.setAttribute('aria-hidden', 'true');
    choice.append(radio, star);
    choices.append(choice);
    radio.addEventListener('change', () => {
      Array.from(choices.children).forEach((item, index) => item.classList.toggle('selected', index < rating));
    });
  }
  stars.append(choices);
  const commentLabel = el('label', 'Comment (optional)');
  const comment = el('textarea', '', 'input');
  comment.maxLength = 1000;
  comment.rows = 3;
  commentLabel.append(comment);
  const submit = el('button', 'Submit review', 'btn btn-primary');
  submit.type = 'submit';
  form.append(stars, commentLabel, submit);
  const reviewed = (message: string) => {
    order.reviewed = true;
    section.replaceChildren(el('p', message, 'order-caption'));
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const selected = choices.querySelector<HTMLInputElement>('input:checked');
    if (!selected || submit.disabled) return;
    void run(submit, async () => {
      try {
        await buyerApi.review(order.id, Number(selected.value), comment.value);
        reviewed('Review submitted.');
        showSuccess('Review submitted.');
      } catch (error) {
        if ((error as { status?: number })?.status === 409 && /already reviewed/i.test(errorMessage(error))) {
          reviewed('Review already submitted.');
        } else throw error;
      }
    });
  });
  details.append(form);
  section.append(details);
  return section;
}

function orderCard(order: LiveOrder, cancel: (order: LiveOrder) => Promise<void>) {
  const card = el('article', '', 'panel order-tile');
  const main = el('div', '', 'order-main');
  const info = el('div', '', 'order-info');
  info.append(
    el('h2', order.foodName),
    el('p', `Sold by ${order.shopName}`, 'order-shop'),
    el('p', `${order.quantity} ${order.quantity === 1 ? 'item' : 'items'}`, 'order-quantity'),
  );
  if (order.createdAt) info.append(el('p', `Ordered ${phDate(order.createdAt)}`, 'order-date'));

  const summary = el('div', '', 'order-summary');
  const statusValue = isPast(order) ? order.status : (order.deliveryStatus ?? order.status);
  const status = el('span', statusValue === 'ready' ? 'Ready for pickup' : label(statusValue), 'order-status');
  status.dataset.tone = order.status === 'cancelled' ? 'danger' : ['ready', 'picked-up', 'delivered'].includes(statusValue) ? 'ok' : 'pending';
  summary.append(
    el('p', 'Order total', 'order-caption'),
    el('p', peso(Number(order.total) + Number(order.deliveryFee ?? 0)), 'order-total'),
    status,
    el('p', `Payment: ${label(order.paymentStatus ?? 'Not recorded')}`, 'order-payment'),
  );
  main.append(orderPhoto(order), info, summary);

  const footer = el('div', '', 'order-footer');
  const fulfillment = el('div', '', 'order-fulfillment');
  if (order.fulfillmentType === 'delivery') {
    fulfillment.append(el('p', 'Delivery address', 'order-caption'), el('p', order.deliveryAddress || 'Not recorded', 'order-location'));
  } else {
    fulfillment.append(el('p', 'Pickup location', 'order-caption'), el('p', order.pickupLocation || 'Not recorded', 'order-location'));
    if (order.pickupCode) {
      const code = el('p', 'Pickup code: ', 'order-code');
      code.append(el('strong', order.pickupCode));
      fulfillment.append(code);
    }
  }
  const completedAt = order.status === 'delivered' ? order.deliveredAt : order.status === 'picked-up' ? order.pickedUpAt : null;
  if (completedAt) fulfillment.append(el('p', `${label(order.status)} ${phDate(completedAt)}`, 'order-date'));

  const actions = el('div', '', 'order-actions');
  actions.append(action('Receipt', () => receipt(order)));
  if (order.status === 'reserved') actions.append(action('Cancel order', () => cancel(order), 'order-cancel'));
  footer.append(fulfillment, actions);
  card.append(main, footer);
  if (canReview(order)) card.append(reviewSection(order));
  return card;
}

function emptyState(tab: OrderTab) {
  const node = el('section', '', 'panel order-empty');
  const browse = el('a', 'Browse shop', 'btn btn-primary');
  browse.href = '/buyer/shop';
  node.append(
    el('h2', tab === 'pending' ? 'No pending orders' : 'No past orders yet'),
    el('p', tab === 'pending' ? 'Your active reservations and deliveries will appear here.' : 'Your completed and cancelled orders will appear here.', 'muted'),
    browse,
  );
  return node;
}

export async function initBuyerOrders(): Promise<void> {
  const root = document.querySelector<HTMLElement>('[data-buyer-orders]');
  if (!root) return;
  const list = root.querySelector<HTMLElement>('[data-orders-list]')!;
  const message = root.querySelector<HTMLElement>('[data-orders-message]')!;
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-order-tab]'));
  const defaultTab: OrderTab = root.dataset.buyerOrders === 'history' ? 'history' : 'pending';
  const tabFromHash = (): OrderTab => location.hash === '#history' ? 'history' : location.hash === '#pending' ? 'pending' : defaultTab;
  let tab = tabFromHash();
  let orders: LiveOrder[] = [];
  let loaded = false;
  let fetching = false;
  let cancelling = false;
  let revision = 0;

  const statusMessage = (text: string, loading = false) => {
    message.textContent = text;
    message.hidden = !text;
    message.classList.toggle('live-loading', loading);
  };
  const updateTabs = () => {
    buttons.forEach((button) => {
      const pending = button.dataset.orderTab === 'pending';
      button.setAttribute('aria-pressed', String(button.dataset.orderTab === tab));
      const count = button.querySelector<HTMLElement>('[data-order-count]');
      if (count) {
        count.hidden = !loaded;
        count.textContent = String(orders.filter((order) => pending ? !isPast(order) : isPast(order)).length);
      }
    });
  };
  const render = () => {
    updateTabs();
    if (!loaded) return;
    const filtered = orders.filter((order) => tab === 'history' ? isPast(order) : !isPast(order));
    list.replaceChildren(...(filtered.length ? filtered.map((order) => orderCard(order, cancelOrder)) : [emptyState(tab)]));
  };
  async function cancelOrder(order: LiveOrder) {
    if (cancelling) return;
    cancelling = true;
    try {
      if (!(await confirmAction('Cancel this reservation?', 'Cancel order', 'Cancel reservation?', true))) return;
      revision++;
      const cancelled = await buyerApi.cancel(order.id);
      orders = orders.map((item) => item.id === cancelled.id ? cancelled : item);
      render();
      showSuccess('Order cancelled.');
    } finally {
      cancelling = false;
    }
  }
  const refresh = async () => {
    if (fetching || cancelling) return;
    fetching = true;
    const requestedRevision = revision;
    if (!loaded) list.setAttribute('aria-busy', 'true');
    try {
      const next = await buyerApi.orders();
      if (requestedRevision !== revision || cancelling) return;
      orders = next;
      loaded = true;
      statusMessage('');
      render();
    } catch (error) {
      if (requestedRevision !== revision) return;
      if (loaded) showError(errorMessage(error));
      else statusMessage(errorMessage(error));
    } finally {
      fetching = false;
      list.removeAttribute('aria-busy');
    }
  };
  buttons.forEach((button) => button.addEventListener('click', () => {
    const selected = button.dataset.orderTab as OrderTab;
    if (selected !== tab) location.hash = selected;
  }));
  window.addEventListener('hashchange', () => {
    const next = tabFromHash();
    if (next !== tab) { tab = next; render(); }
  });
  updateTabs();
  try {
    await requireRole('buyer');
    await refresh();
    // Keep pending orders current without interrupting a review in history.
    const timer = window.setInterval(() => {
      if (tab === 'pending' && document.visibilityState === 'visible' && !list.contains(document.activeElement)) void refresh();
    }, 30000);
    window.addEventListener('pagehide', () => window.clearInterval(timer), { once: true });
  } catch (error) {
    statusMessage(errorMessage(error));
    list.removeAttribute('aria-busy');
  }
}
