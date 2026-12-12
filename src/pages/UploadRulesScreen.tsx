import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useUser } from '../util/queries/auth';
import { useUploadRules, formatSize } from '../util/queries/generalSettings';
import { PAGE_BG, LINE, INK, MUTED, Panel } from '../components/ScreenKit';
import ScreenHeader from '../components/ScreenHeader';

// ---------- helpers ----------

// Accepts an array ["pdf", ".docx"] or a string "pdf, docx" and returns ["PDF", "DOCX"]
function toExtensions(input: unknown): string[] {
  const list = Array.isArray(input)
    ? input
    : typeof input === 'string'
    ? input.split(',')
    : [];
  return list
    .map(t => String(t).trim().replace(/^\./, '').toUpperCase())
    .filter(Boolean);
}

// Each file family gets its own colour so types are recognisable at a glance
const TYPE_COLORS: Record<string, string> = {
  PDF: '#DC2626',
  DOC: '#2563EB',
  DOCX: '#2563EB',
  XLS: '#16A34A',
  XLSX: '#16A34A',
  CSV: '#0D9488',
  JPG: '#D97706',
  JPEG: '#D97706',
  PNG: '#7C3AED',
};

// Split "5 MB" into ["5", "MB"] so the number can be shown large
function splitSize(kb: number): { value: string; unit: string } {
  const text = formatSize(kb);
  const match = String(text).match(/^([\d.,]+)\s*(.*)$/);
  return match
    ? { value: match[1], unit: match[2] }
    : { value: String(text), unit: '' };
}

// ---------- building blocks ----------

function Stat({
  value,
  unit,
  label,
  color,
  first,
}: {
  value: string;
  unit?: string;
  label: string;
  color: string;
  first?: boolean;
}) {
  return (
    <View
      className="flex-1 items-center py-4 px-2"
      style={first ? undefined : { borderLeftWidth: 1, borderLeftColor: LINE }}
    >
      <View className="flex-row items-end">
        <Text
          className="text-[28px] font-extrabold"
          style={{ color, lineHeight: 32 }}
        >
          {value}
        </Text>
        {!!unit && (
          <Text
            className="text-[13px] font-bold ml-1 mb-1"
            style={{ color: MUTED }}
          >
            {unit}
          </Text>
        )}
      </View>
      <Text
        className="text-[11px] mt-1 text-center"
        style={{ color: MUTED }}
        numberOfLines={2}
      >
        {label}
      </Text>
    </View>
  );
}

function TypeChip({ ext }: { ext: string }) {
  const color = TYPE_COLORS[ext] || '#475569';
  return (
    <View
      className="rounded-lg px-3 py-1.5 mr-2 mb-2"
      style={{
        backgroundColor: color + '14',
        borderWidth: 1,
        borderColor: color + '33',
      }}
    >
      <Text className="text-[13px] font-bold" style={{ color }}>
        .{ext}
      </Text>
    </View>
  );
}

function RuleCard({
  title,
  hint,
  badge,
  badgeColor,
  types,
  children,
}: {
  title: string;
  hint: string;
  badge: string;
  badgeColor: string;
  types: string[];
  children?: React.ReactNode;
}) {
  return (
    <View className="mb-4">
      <Panel>
        <View className="px-4 pt-4 pb-2 flex-row items-center">
          <View
            className="w-10 h-10 rounded-xl items-center justify-center mr-3"
            style={{ backgroundColor: badgeColor + '1A' }}
          >
            <Text
              className="text-[11px] font-extrabold"
              style={{ color: badgeColor }}
            >
              {badge}
            </Text>
          </View>
          <View className="flex-1">
            <Text className="text-[16px] font-bold" style={{ color: INK }}>
              {title}
            </Text>
            <Text className="text-[12px] mt-0.5" style={{ color: MUTED }}>
              {hint}
            </Text>
          </View>
        </View>

        <View className="px-4 pt-2 flex-row flex-wrap">
          {types.map(ext => (
            <TypeChip key={ext} ext={ext} />
          ))}
        </View>

        {children}
      </Panel>
    </View>
  );
}

function LimitLine({
  label,
  value,
  color,
}: {
  label: string;
  value: string;
  color: string;
}) {
  return (
    <View
      className="px-4 py-3 flex-row items-center justify-between"
      style={{ borderTopWidth: 1, borderTopColor: LINE }}
    >
      <Text className="text-[13px]" style={{ color: MUTED }}>
        {label}
      </Text>
      <View
        className="rounded-full px-3 py-1"
        style={{ backgroundColor: color + '14' }}
      >
        <Text className="text-[13px] font-bold" style={{ color }}>
          {value}
        </Text>
      </View>
    </View>
  );
}

// Read-only view of the system's upload settings
export default function UploadRulesScreen() {
  const navigation = useNavigation<any>();
  const { data: userData } = useUser();
  const themeColor = userData?.settings?.theme_color || '#1D4ED8';
  const { rules, isLoading, isFallback, refetch } = useUploadRules();

  const fileSize = splitSize(rules?.max_upload_size_kb);
  const imageSize = splitSize(rules?.max_image_size_kb);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: PAGE_BG }}
      contentContainerStyle={{ paddingBottom: 110 }}
      showsVerticalScrollIndicator={false}
    >
      <ScreenHeader
        title="Upload rules"
        subtitle="File and photo limits set by your school"
      />

      <View className="px-5" style={{ marginTop: -56 }}>
        {isLoading ? (
          <Panel>
            <View className="py-10">
              <ActivityIndicator color={themeColor} />
            </View>
          </Panel>
        ) : isFallback ? (
          <Panel>
            <View className="items-center px-6 py-10">
              <Text
                className="text-[14px] font-semibold"
                style={{ color: INK }}
              >
                Couldn't load the upload rules
              </Text>
              <Text
                className="text-[13px] mt-1 text-center"
                style={{ color: MUTED }}
              >
                Check your connection and try again.
              </Text>
              <Pressable
                onPress={() => refetch()}
                className="mt-4 rounded-full px-5 py-2.5"
                style={{ backgroundColor: themeColor }}
              >
                <Text className="text-[13px] font-semibold text-white">
                  Try again
                </Text>
              </Pressable>
            </View>
          </Panel>
        ) : (
          <>
            {/* At-a-glance limits */}
            <View className="mb-4">
              <Panel>
                <View className="flex-row">
                  <Stat
                    first
                    value={fileSize.value}
                    unit={fileSize.unit}
                    label="Max per document"
                    color={themeColor}
                  />
                  <Stat
                    value={imageSize.value}
                    unit={imageSize.unit}
                    label="Max per photo"
                    color={themeColor}
                  />
                  <Stat
                    value={String(rules.max_task_photos_per_log)}
                    unit="photos"
                    label="Per time log"
                    color={themeColor}
                  />
                </View>
              </Panel>
            </View>

            {/* Documents */}
            <RuleCard
              title="Documents"
              hint="Reports, forms and spreadsheets"
              badge="DOC"
              badgeColor="#2563EB"
              types={toExtensions(rules.allowed_file_types)}
            >
              <LimitLine
                label="Maximum size per file"
                value={formatSize(rules.max_upload_size_kb)}
                color="#2563EB"
              />
            </RuleCard>

            <View
              className="flex-row rounded-xl px-3.5 py-3 mb-5 -mt-1"
              style={{ backgroundColor: themeColor + '12' }}
            >
              <Text
                className="text-[13px] font-bold mr-2"
                style={{ color: themeColor }}
              >
                Note
              </Text>
              <Text className="text-[12px] flex-1" style={{ color: MUTED }}>
                Some requirements accept only some of these types.
              </Text>
            </View>

            {/* Photos */}
            <RuleCard
              title="Photos"
              hint="Pictures for requirements and task logs"
              badge="IMG"
              badgeColor="#D97706"
              types={toExtensions(rules.allowed_image_types)}
            >
              <LimitLine
                label="Maximum size per image"
                value={formatSize(rules.max_image_size_kb)}
                color="#D97706"
              />
              <LimitLine
                label="Task photos per time log"
                value={String(rules.max_task_photos_per_log)}
                color="#D97706"
              />
            </RuleCard>
          </>
        )}

        <Pressable
          onPress={() => navigation.goBack()}
          className="items-center rounded-full py-3 mt-1"
          style={{ borderWidth: 1.5, borderColor: themeColor }}
        >
          <Text
            className="text-[14px] font-semibold"
            style={{ color: themeColor }}
          >
            Back
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
