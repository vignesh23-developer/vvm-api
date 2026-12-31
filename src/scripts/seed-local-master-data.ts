/**
 * Local-only, idempotent master data seeder for property categories,
 * feature groups, feature categories, feature options, and category-feature mappings.
 * Refuses to run outside development or against non-local or non-vvm_dev databases.
 *
 * Usage:
 *   NODE_ENV=development DB_HOST=127.0.0.1 DB_NAME=vvm_dev \
 *     npx ts-node -r tsconfig-paths/register src/scripts/seed-local-master-data.ts
 */

import 'reflect-metadata';
import * as dotenv from 'dotenv';
import { AppDataSource } from '../config/typeorm.config';
import { PropertyCategory } from '../modules/master/entities/property-category.entity';
import { AdCategory } from '../modules/master/entities/ad-category.entity';
import { FeatureGroup } from '../modules/master/entities/feature-group.entity';
import { FeatureCategory } from '../modules/master/entities/feature-category.entity';
import { FeatureOption } from '../modules/master/entities/feature-option.entity';
import { PropertyCategoryFeatureMapping } from '../modules/master/entities/property-category-feature-mapping.entity';
import { InputType } from '../modules/master/enums/InputType';

if (require.main === module) {
  dotenv.config({ path: '.env.development' });
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

export function assertLocalDevelopment(env: NodeJS.ProcessEnv = process.env): void {
  const nodeEnv = (env.NODE_ENV || '').trim().toLowerCase();
  if (nodeEnv !== 'development') {
    throw new Error(
      `Refusing to seed master data: NODE_ENV must be "development" (got "${nodeEnv || 'unset'}").`
    );
  }

  const dbHost = (env.DB_HOST || '').trim().toLowerCase();
  if (!LOCAL_HOSTS.has(dbHost)) {
    throw new Error(
      `Refusing to seed master data: DB_HOST must be a local host (got "${dbHost || 'unset'}").`
    );
  }

  const dbName = (env.DB_NAME || '').trim();
  if (dbName !== 'vvm_dev') {
    throw new Error(
      `Refusing to seed master data: DB_NAME must be "vvm_dev" (got "${dbName || 'unset'}").`
    );
  }
}

interface SeedFeatureDef {
  code: string;
  name: string;
  description: string;
  inputType: InputType;
  groupName: string;
  isMandatory: boolean;
  isFilterable: boolean;
  sortOrder: number;
  options: Array<{ name: string; value: string; sortOrder: number }>;
}

const PROPERTY_CATEGORIES: Array<{
  name: string;
  description: string;
  icon: string;
  sortOrder: number;
  featureCodes: string[];
}> = [
  {
    name: 'House',
    description: 'Independent residential house',
    icon: 'home',
    sortOrder: 1,
    featureCodes: ['BHK', 'FACING', 'FURNISHING', 'PARKING', 'AMENITIES'],
  },
  {
    name: 'Apartment',
    description: 'Multi-unit residential building',
    icon: 'apartment',
    sortOrder: 2,
    featureCodes: ['BHK', 'FACING', 'FURNISHING', 'PARKING', 'AMENITIES'],
  },
  {
    name: 'Villa',
    description: 'Luxury independent villa',
    icon: 'villa',
    sortOrder: 3,
    featureCodes: ['BHK', 'FACING', 'FURNISHING', 'PARKING', 'AMENITIES'],
  },
  {
    name: 'Plot',
    description: 'Residential or commercial plot',
    icon: 'landscape',
    sortOrder: 4,
    featureCodes: ['FACING'],
  },
  {
    name: 'Layout',
    description: 'Approved layout development',
    icon: 'map',
    sortOrder: 5,
    featureCodes: ['FACING'],
  },
  {
    name: 'Commercial',
    description: 'Office, shop, or commercial space',
    icon: 'business',
    sortOrder: 6,
    featureCodes: ['FACING', 'PARKING', 'AMENITIES'],
  },
  {
    name: 'Land',
    description: 'Agricultural or open land parcel',
    icon: 'terrain',
    sortOrder: 7,
    featureCodes: ['FACING'],
  },
];

const AD_CATEGORIES: Array<{
  name: string;
  description: string;
  icon: string;
  sortOrder: number;
}> = [
  {
    name: 'Paints',
    description: 'Residential and commercial painting services',
    icon: 'format_paint',
    sortOrder: 1,
  },
  {
    name: 'Maintenance',
    description: 'Building and property maintenance services',
    icon: 'build',
    sortOrder: 2,
  },
  {
    name: 'Plumbing',
    description: 'Plumbing installation and repair services',
    icon: 'plumbing',
    sortOrder: 3,
  },
  {
    name: 'Electrical',
    description: 'Electrical wiring, fittings, and repair services',
    icon: 'electrical_services',
    sortOrder: 4,
  },
  {
    name: 'Interior Design',
    description: 'Home and office interior design services',
    icon: 'design_services',
    sortOrder: 5,
  },
  {
    name: 'Carpentry',
    description: 'Woodwork, furniture, and modular kitchen services',
    icon: 'carpenter',
    sortOrder: 6,
  },
  {
    name: 'Cleaning',
    description: 'Deep cleaning and housekeeping services',
    icon: 'cleaning_services',
    sortOrder: 7,
  },
  {
    name: 'Packers & Movers',
    description: 'Relocation and shifting services',
    icon: 'local_shipping',
    sortOrder: 8,
  },
];

const FEATURE_GROUPS: Array<{ name: string; icon: string; sortOrder: number }> = [
  { name: 'Basic Details', icon: 'info', sortOrder: 1 },
  { name: 'Amenities', icon: 'star', sortOrder: 2 },
];

const FEATURE_CATEGORIES: SeedFeatureDef[] = [
  {
    code: 'BHK',
    name: 'BHK Configuration',
    description: 'Number of bedrooms, hall, and kitchen',
    inputType: InputType.SINGLE_SELECT,
    groupName: 'Basic Details',
    isMandatory: false,
    isFilterable: true,
    sortOrder: 1,
    options: [
      { name: '1 BHK', value: '1_BHK', sortOrder: 1 },
      { name: '2 BHK', value: '2_BHK', sortOrder: 2 },
      { name: '3 BHK', value: '3_BHK', sortOrder: 3 },
      { name: '4 BHK', value: '4_BHK', sortOrder: 4 },
      { name: '4+ BHK', value: '4_PLUS_BHK', sortOrder: 5 },
    ],
  },
  {
    code: 'FACING',
    name: 'Facing',
    description: 'Directional facing of the property',
    inputType: InputType.SINGLE_SELECT,
    groupName: 'Basic Details',
    isMandatory: false,
    isFilterable: true,
    sortOrder: 2,
    options: [
      { name: 'East', value: 'EAST', sortOrder: 1 },
      { name: 'West', value: 'WEST', sortOrder: 2 },
      { name: 'North', value: 'NORTH', sortOrder: 3 },
      { name: 'South', value: 'SOUTH', sortOrder: 4 },
      { name: 'North-East', value: 'NORTH_EAST', sortOrder: 5 },
      { name: 'North-West', value: 'NORTH_WEST', sortOrder: 6 },
      { name: 'South-East', value: 'SOUTH_EAST', sortOrder: 7 },
      { name: 'South-West', value: 'SOUTH_WEST', sortOrder: 8 },
    ],
  },
  {
    code: 'FURNISHING',
    name: 'Furnishing',
    description: 'Furnishing status of the property',
    inputType: InputType.SINGLE_SELECT,
    groupName: 'Basic Details',
    isMandatory: false,
    isFilterable: true,
    sortOrder: 3,
    options: [
      { name: 'Unfurnished', value: 'UNFURNISHED', sortOrder: 1 },
      { name: 'Semi-Furnished', value: 'SEMI_FURNISHED', sortOrder: 2 },
      { name: 'Fully Furnished', value: 'FULLY_FURNISHED', sortOrder: 3 },
    ],
  },
  {
    code: 'PARKING',
    name: 'Parking',
    description: 'Available parking spaces',
    inputType: InputType.SINGLE_SELECT,
    groupName: 'Basic Details',
    isMandatory: false,
    isFilterable: true,
    sortOrder: 4,
    options: [
      { name: 'None', value: 'NONE', sortOrder: 1 },
      { name: '1 Covered', value: '1_COVERED', sortOrder: 2 },
      { name: '2 Covered', value: '2_COVERED', sortOrder: 3 },
      { name: 'Open Parking', value: 'OPEN', sortOrder: 4 },
    ],
  },
  {
    code: 'AMENITIES',
    name: 'Amenities',
    description: 'Property and community amenities',
    inputType: InputType.MULTI_SELECT,
    groupName: 'Amenities',
    isMandatory: false,
    isFilterable: true,
    sortOrder: 5,
    options: [
      { name: 'Lift', value: 'LIFT', sortOrder: 1 },
      { name: 'Security', value: 'SECURITY', sortOrder: 2 },
      { name: 'Power Backup', value: 'POWER_BACKUP', sortOrder: 3 },
      { name: 'Gym', value: 'GYM', sortOrder: 4 },
      { name: 'Swimming Pool', value: 'SWIMMING_POOL', sortOrder: 5 },
      { name: 'Park', value: 'PARK', sortOrder: 6 },
    ],
  },
];

async function seedLocalMasterData(): Promise<void> {
  assertLocalDevelopment();
  await AppDataSource.initialize();

  try {
    const propertyCategoryRepo = AppDataSource.getRepository(PropertyCategory);
    const adCategoryRepo = AppDataSource.getRepository(AdCategory);
    const featureGroupRepo = AppDataSource.getRepository(FeatureGroup);
    const featureCategoryRepo = AppDataSource.getRepository(FeatureCategory);
    const featureOptionRepo = AppDataSource.getRepository(FeatureOption);
    const mappingRepo = AppDataSource.getRepository(
      PropertyCategoryFeatureMapping
    );

    const groupByName = new Map<string, FeatureGroup>();
    for (const fgDef of FEATURE_GROUPS) {
      let fg = await featureGroupRepo.findOne({ where: { name: fgDef.name } });
      if (!fg) {
        fg = featureGroupRepo.create({
          name: fgDef.name,
          icon: fgDef.icon,
          sort_order: fgDef.sortOrder,
          is_active: true,
        });
        fg = await featureGroupRepo.save(fg);
      }
      groupByName.set(fg.name, fg);
    }

    const featureByCode = new Map<string, FeatureCategory>();
    for (const fcDef of FEATURE_CATEGORIES) {
      let fc = await featureCategoryRepo.findOne({ where: { code: fcDef.code } });
      const group = groupByName.get(fcDef.groupName);
      if (!fc) {
        fc = featureCategoryRepo.create({
          code: fcDef.code,
          name: fcDef.name,
          description: fcDef.description,
          input_type: fcDef.inputType,
          is_mandatory: fcDef.isMandatory,
          is_filterable: fcDef.isFilterable,
          sort_order: fcDef.sortOrder,
          is_active: true,
          group_id: group?.id,
        });
        fc = await featureCategoryRepo.save(fc);
      }
      featureByCode.set(fc.code, fc);

      for (const optDef of fcDef.options) {
        const existingOpt = await featureOptionRepo.findOne({
          where: { feature_category_id: fc.id, name: optDef.name },
        });
        if (!existingOpt) {
          await featureOptionRepo.save(
            featureOptionRepo.create({
              feature_category_id: fc.id,
              name: optDef.name,
              value: optDef.value,
              sort_order: optDef.sortOrder,
              is_active: true,
            })
          );
        }
      }
    }

    for (const pcDef of PROPERTY_CATEGORIES) {
      let pc = await propertyCategoryRepo.findOne({
        where: { name: pcDef.name },
      });
      if (!pc) {
        pc = propertyCategoryRepo.create({
          name: pcDef.name,
          description: pcDef.description,
          icon: pcDef.icon,
          sort_order: pcDef.sortOrder,
          is_active: true,
        });
        pc = await propertyCategoryRepo.save(pc);
      } else if (!pc.is_active) {
        pc.is_active = true;
        pc = await propertyCategoryRepo.save(pc);
      }

      for (const [idx, code] of pcDef.featureCodes.entries()) {
        const fc = featureByCode.get(code);
        if (!fc) continue;

        const existingMapping = await mappingRepo.findOne({
          where: {
            property_category_id: pc.id,
            feature_category_id: fc.id,
          },
        });

        if (!existingMapping) {
          await mappingRepo.save(
            mappingRepo.create({
              property_category_id: pc.id,
              feature_category_id: fc.id,
              is_mandatory: fc.is_mandatory,
              is_filterable: fc.is_filterable,
              sort_order: idx + 1,
              is_active: true,
            })
          );
        }
      }
    }

    for (const acDef of AD_CATEGORIES) {
      let ac = await adCategoryRepo.findOne({ where: { name: acDef.name } });
      if (!ac) {
        ac = adCategoryRepo.create({
          name: acDef.name,
          description: acDef.description,
          icon: acDef.icon,
          sort_order: acDef.sortOrder,
          is_active: true,
        });
        await adCategoryRepo.save(ac);
      } else if (!ac.is_active) {
        ac.is_active = true;
        await adCategoryRepo.save(ac);
      }
    }

    const totalCategories = await propertyCategoryRepo.count();
    const totalAdCategories = await adCategoryRepo.count();
    const totalMappings = await mappingRepo.count();
    console.log(
      `Local master data seeded successfully (property_categories=${totalCategories}, ad_categories=${totalAdCategories}, mappings=${totalMappings}).`
    );
  } finally {
    await AppDataSource.destroy();
  }
}

if (require.main === module) {
  seedLocalMasterData().catch((err) => {
    console.error('Failed to seed local master data:', err.message);
    process.exit(1);
  });
}
