import { bodyAssetReferences } from '../../../packages/content-schema/body-media';
import type { EnglishText } from '../../src/features/english/model';
import { buildPublicationAssets } from '../services/publication-assets';
import { englishSnapshot, type EnglishCandidate } from '../services/english-snapshot';
import type { MediaBucket } from '../routes/media';
import type { Database } from '../repositories/content-drafts';
import type { Delivery, DeliveryResult, PublicationDelivery } from '../services/publication';

import { buildPublicationManifest } from '../services/publication-manifest';

/** Loopback runner builds and atomically activates real static Astro releases. */
export class LocalPublicationDelivery implements PublicationDelivery {
  readonly supportsLocalBlog = true;
  constructor(
    private db: Database,
    private port = 8789,
    readonly localSiteOrigin = 'http://127.0.0.1:4327',
    private media?: MediaBucket,
  ) {}
  async previewEnglish(text: EnglishText, publishedAt?: string) {
    const ids = new Set(bodyAssetReferences(text.body.doc).map((ref) => ref.id));
    const { assets } = await buildPublicationAssets(this.db, this.media, ids);
    return this.send<{ html: string }>('english-preview', {
      text: { ...text, publishedAt },
      assets,
    });
  }
  private async send<T = DeliveryResult>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`http://127.0.0.1:${this.port}/${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'X-CMS-Runner': 'local-publication', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch((error) => {
      console.error('Local runner connection:', String(error));
      throw error;
    });
    if (!response.ok) {
      console.error('Local runner status', response.status);
      throw new Error('runner_unavailable');
    }
    return response.json();
  }
  async deploy(delivery: Delivery, candidate?: EnglishCandidate): Promise<DeliveryResult> {
    let manifest;
    try {
      manifest = await buildPublicationManifest(
        this.db,
        this.media,
        delivery,
        undefined,
        false,
        await englishSnapshot(this.db, candidate),
      );
    } catch {
      return {
        status: 'failed',
        operationId: delivery.operationId,
        attempt: delivery.attempt,
        hash: delivery.hash,
        receipt: 'snapshot-validation-failed',
      };
    }
    // An English-only release checks the English URL without changing the Japanese route plan.
    return this.send<DeliveryResult>(
      'deploy',
      candidate
        ? {
            ...manifest,
            englishChange: {
              path: '/en' + delivery.routes.canonicalPath,
              visible: !!candidate.text,
            },
          }
        : manifest,
    );
  }
  inspectEnglish(operationId: string, hash: string) {
    return this.send<DeliveryResult | { status: 'missing' }>('inspect', {
      english: true,
      delivery: { operationId, hash, attempt: 1 },
    });
  }
  inspect(delivery: Delivery) {
    return this.send('inspect', { delivery });
  }
}
