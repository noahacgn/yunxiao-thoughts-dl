export type ThoughtsNodeType = 'document' | 'folder' | 'file' | string;

export interface ThoughtsWorkspace {
  readonly _id?: string;
  readonly id?: string;
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;
}

export interface ThoughtsNode {
  readonly _id?: string;
  readonly id?: string;
  readonly _nodeId?: string;
  readonly nodeId?: string;
  readonly documentId?: string;
  readonly fileId?: string;
  readonly type?: ThoughtsNodeType;
  readonly title?: string;
  readonly name?: string;
  readonly pos?: number;
  readonly children?: readonly ThoughtsNode[];
}

export interface ThoughtsSectionContent {
  readonly type?: string;
  readonly raw?: unknown;
  readonly text?: string;
  readonly entities?: readonly ThoughtsInlineEntity[];
  readonly data?: unknown;
  readonly [key: string]: unknown;
}

export interface ThoughtsSection {
  readonly _id?: string;
  readonly id?: string;
  readonly pos?: number;
  readonly type?: string;
  readonly content?: ThoughtsSectionContent;
  readonly [key: string]: unknown;
}

export interface ThoughtsSectionsPage {
  readonly result?: readonly ThoughtsSection[];
  readonly data?: readonly ThoughtsSection[];
  readonly nextPageToken?: string | null;
}

export interface ThoughtsInlineEntity {
  readonly type?: string;
  readonly offset?: number;
  readonly length?: number;
  readonly start?: number;
  readonly end?: number;
  readonly url?: string;
  readonly href?: string;
  readonly data?: Record<string, unknown>;
  readonly [key: string]: unknown;
}

export interface NormalizedThoughtsAsset {
  readonly assetId: string;
  readonly kind: 'image' | 'attachment' | 'file';
  readonly sourceUrl?: string;
  readonly fileName?: string;
  readonly fileSize?: number;
  readonly mimeType?: string;
  readonly fileKey?: string;
  readonly title: string;
}

export interface MarkdownWarning {
  readonly sectionId: string;
  readonly type: string;
  readonly message: string;
}

export interface ThoughtsFileVersion {
  readonly _id?: string;
  readonly id?: string;
  readonly downloadUrl?: string;
  readonly fileName?: string;
  readonly fileSize?: number;
  readonly mimeType?: string;
  readonly [key: string]: unknown;
}
