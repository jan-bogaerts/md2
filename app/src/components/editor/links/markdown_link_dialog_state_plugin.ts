import {
    linkDialogState$,
    realmPlugin,
    type EditLinkDialog,
    type InactiveLinkDialog,
    type PreviewLinkDialog,
    type Realm,
} from '@mdxeditor/editor';
import { dialogService } from '../../../services/dialog_service';

type LinkDialogState = InactiveLinkDialog | PreviewLinkDialog | EditLinkDialog;
type LinkDialogStateComparator = (previous: LinkDialogState | undefined, next: LinkDialogState) => boolean;

/** Private gurx Realm field holding per-node equality checks; skipped publications do not notify subscribers. */
interface RealmDistinctNodes {
    distinctNodes?: Map<symbol, LinkDialogStateComparator>;
}

/** Treats every inactive link-dialog state as equal, so ordinary selection changes do not republish it. */
function linkDialogStateUnchanged(previous: LinkDialogState | undefined, next: LinkDialogState) {
    return previous === next || (previous?.type === 'inactive' && next.type === 'inactive');
}

function registerLinkDialogStateComparator(realm: Realm) {
    realm.getValue(linkDialogState$);
    const { distinctNodes } = realm as unknown as RealmDistinctNodes;
    if (!distinctNodes) {
        const error = new Error('MDXEditor realm no longer exposes distinctNodes; link dialog state publishes on every selection change');
        dialogService.error(error, { fallbackMessage: 'Link dialog optimization could not be applied' });
        return;
    }

    distinctNodes.set(linkDialogState$, linkDialogStateUnchanged);
}

/**
 * MDXEditor publishes a new inactive link-dialog state for every selection change while typing outside a link,
 * which rerenders `LinkDialog`. This plugin must follow `linkDialogPlugin` in the plugin list.
 */
export const markdownLinkDialogStatePlugin = realmPlugin({init: registerLinkDialogStateComparator});
