import { In, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException
} from '@nestjs/common';
import { Property } from '../../entities/properties.entity';
import {
  assertOwnerOrAdmin,
  isAdmin,
  RequestUser
} from '../../../../common/security/access';
import {
  PROPERTY_MEDIA_KINDS,
  PROPERTY_MEDIA_MAX_BYTES,
  validateUpload
} from '../../../../common/security/file-validation';
import { PropertyMedia } from '../../entities/property-media.entity';
import { PropertyMediaDto } from '../dto/property-media.dto';
import { UpdatePropertyMediaDto } from '../dto/update-property-media.dto';
import { S3StorageService } from '../../../shared/storage/s3-storage.service';
import { UploadMediaMeta } from '../types/upload-media-meta';
import { UploadedFile } from '../types/uploaded-file';
import {
  getYoutubeThumbnail,
  isInstagramUrl,
  isSupportedExternalVideoUrl
} from '../utils/external-video-url';
import {
  canViewListing,
  VISIBILITY_COLUMNS
} from '../../properties/utils/public-listing.util';
import { UpdatePropertyImageDto } from '../dto/update-property-image.dto';

@Injectable()
export class PropertyMediaService {
  private readonly logger = new Logger(PropertyMediaService.name);

  constructor(
    @InjectRepository(PropertyMedia) private readonly mediaRepo: Repository<PropertyMedia>,
    private readonly s3: S3StorageService,
    @InjectRepository(Property)
    private readonly propertyRepo: Repository<Property>,
  ) {}

  private async getOwnerId(propertyId: string): Promise<string> {
    const property = await this.propertyRepo.findOne({
      where: { id: propertyId },
      select: ['id', 'owner_id']
    });
    if (!property) throw new NotFoundException('Property not found');
    return property.owner_id;
  }

  /** Throws unless the caller owns the property or is an admin. */
  async assertCanManage(propertyId: string, user: RequestUser): Promise<void> {
    assertOwnerOrAdmin(
      user,
      await this.getOwnerId(propertyId),
      'You can only manage media of your own properties'
    );
  }

  // Stored URLs are rendered as links and sources by the clients
  private assertHttpUrl(value?: string | null): void {
    if (!value) return;
    let protocol = '';
    try {
      protocol = new URL(value).protocol;
    } catch {
      // handled below
    }
    if (protocol !== 'https:' && protocol !== 'http:') {
      throw new BadRequestException('Media URL must be an http(s) address');
    }
  }

  private async deleteObjects(media: PropertyMedia[]): Promise<void> {
    for (const { key } of media) {
      if (!key) continue;
      try {
        await this.s3.delete({ key });
      } catch {
        this.logger.error(`Failed to delete stored file ${key}`);
      }
    }
  }

  async findByPropertyId(propId: string, viewer?: RequestUser | null) {
    const property = await this.propertyRepo.findOne({
      where: { id: propId },
      select: [...VISIBILITY_COLUMNS]
    });
    if (!property || !canViewListing(property, viewer)) return [];

    const media = await this.mediaRepo.find({
      where: { property_id: propId },
      order: { sort_order: 'ASC', created_at: 'ASC' }
    });
    if (!media.some((m) => isInstagramUrl(m.url))) return media;

    // Instagram links stay locked until an enquiry, as in PropertyService
    const viewerId = viewer?.id ?? viewer?.sub;
    const canSeeAll =
      isAdmin(viewer) ||
      (!!viewerId && viewerId === property.owner_id);
    return canSeeAll ? media : media.filter((m) => !isInstagramUrl(m.url));
  }

  async updateImage(
    imageId: string,
    updateDto: UpdatePropertyImageDto,
    user: RequestUser
  ) {
    const image = await this.mediaRepo.findOne({ where: { id: imageId } });
    if (!image) {
      throw new NotFoundException('Image not found');
    }
    await this.assertCanManage(image.property_id, user);

    if (updateDto.is_primary) {
      await this.mediaRepo.update(
        { property_id: image.property_id },
        { is_primary: false }
      );
    }

    await this.mediaRepo.update(imageId, updateDto);
    return this.mediaRepo.findOne({ where: { id: imageId } });
  }

  // Add media by URLs (no upload)
  async addMedia(propertyId: string, media: PropertyMediaDto[]) {
    if (!Array.isArray(media)) {
      throw new BadRequestException('A list of media items is expected');
    }
    for (const m of media) {
      if (!m?.url) throw new BadRequestException('Media URL is required');
      this.assertHttpUrl(m.url);
      this.assertHttpUrl(m.thumbnail_url);
    }

    const rows = media.map((m) => {
      let thumbnail_url = m.thumbnail_url;
      if (m.media_type === 'VIDEO' && m.url && !thumbnail_url && isSupportedExternalVideoUrl(m.url)) {
        thumbnail_url = getYoutubeThumbnail(m.url) ?? undefined;
      }

      return this.mediaRepo.create({
        property_id: propertyId,
        media_type: m.media_type,
        url: m.url,
        thumbnail_url,
        title: m.title,
        description: m.description,
        is_primary: !!m.is_primary,
        media_category: m.media_category,
        sort_order: m.sort_order ?? 0,
      } as any);
    });
    if (rows.length) await this.mediaRepo.save(rows as any);
    return this.mediaRepo.find({ where: { property_id: propertyId as any } });
  }

  // Upload files to S3 and add media rows
  async uploadAndAddMedia(
    propertyId: string,
    files: UploadedFile[],
    metas?: UploadMediaMeta[] | UploadMediaMeta,
  ) {
    // Check every file before storing the first one
    const checked = (files || []).map((file) =>
      validateUpload(file, PROPERTY_MEDIA_KINDS, PROPERTY_MEDIA_MAX_BYTES)
    );
    const results: PropertyMedia[] = [];
    for (let i = 0; i < (files || []).length; i++) {
      const file = files[i];
      const meta = Array.isArray(metas) ? metas[i] : metas;

      const { contentType, safeName } = checked[i];
      const key = `properties/${propertyId}/${safeName}`;
      const uploaded = await this.s3.upload({
        key,
        body: file.buffer,
        contentType,
        acl: 'public-read',
        metadata: {
          property_id: propertyId,
        },
      });

      const row = this.mediaRepo.create({
        property_id: propertyId,
        media_type: meta?.media_type || 'IMAGE',
        url: uploaded.url,
        thumbnail_url: undefined,
        title: meta?.title,
        description: meta?.description,
        is_primary: !!meta?.is_primary,
        media_category: meta?.media_category,
        sort_order: meta?.sort_order ?? 0,
        original_filename: file.originalname || null,
        content_type: contentType,
        file_size: file.size || null,
        key: key
      } as any);
      const saved = await this.mediaRepo.save(row as any);
      results.push(saved);
    }
    return results;
  }

  async updateMedia(propertyId: string, changes: UpdatePropertyMediaDto) {
    if (changes.removed?.length) {
      const removed = await this.mediaRepo.find({
        where: { id: In(changes.removed), property_id: propertyId as any }
      });
      await this.mediaRepo.delete({ id: In(changes.removed), property_id: propertyId as any });
      await this.deleteObjects(removed);
    }
    if (changes.added?.length) {
      await this.addMedia(propertyId, changes.added);
    }
    if (changes.updated?.length) {
      for (const upd of changes.updated) {
        await this.mediaRepo.update(
          { id: upd.id, property_id: propertyId as any },
          {
            title: upd.title,
            description: upd.description,
            is_primary: upd.is_primary,
            media_category: upd.media_category,
            sort_order: upd.sort_order,
          } as any,
        );
      }
    }
    return this.mediaRepo.find({ where: { property_id: propertyId as any } });
  }

  async removeMediaItem(propertyId: string, mediaId: string) {

    const media = await this.mediaRepo.findOne({ where: { id: mediaId as any, property_id: propertyId as any } });
    if (media) {
      await this.mediaRepo.delete({ id: mediaId as any, property_id: propertyId as any });
      await this.deleteObjects([media]);
    }

    return { success: true };
  }
}