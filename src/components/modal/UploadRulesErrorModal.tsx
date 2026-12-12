import React from 'react';
import { Modal, Pressable, Text, View, StyleSheet } from 'react-native';
import { AlertCircle, SlidersHorizontal } from 'lucide-react-native';
import { INK, LINE, MUTED } from '../ScreenKit';

type Props = {
  visible: boolean;
  title: string;
  message: string;
  themeColor: string;
  onClose: () => void;
  onViewRules: () => void;
  /** Draw as an overlay instead of a new Modal (use inside another Modal) */
  inline?: boolean;
};

export default function UploadRulesErrorModal({
  visible,
  title,
  message,
  themeColor,
  onClose,
  onViewRules,
  inline,
}: Props) {
  if (!visible) return null;

  const card = (
    <View style={styles.backdrop}>
      <View className="bg-white rounded-3xl p-6 w-full max-w-sm items-center">
        <View
          className="h-14 w-14 rounded-full items-center justify-center mb-4"
          style={{ backgroundColor: '#FEE2E2' }}
        >
          <AlertCircle color="#DC2626" size={28} strokeWidth={2.25} />
        </View>
        <Text
          className="text-lg font-bold text-center mb-2"
          style={{ color: INK }}
        >
          {title}
        </Text>
        <Text
          className="text-sm text-center mb-6 leading-5"
          style={{ color: MUTED }}
        >
          {message}
        </Text>
        <Pressable
          onPress={onViewRules}
          className="w-full flex-row items-center justify-center py-3.5 rounded-2xl"
          style={{ backgroundColor: themeColor }}
        >
          <SlidersHorizontal color="#fff" size={16} strokeWidth={2.25} />
          <Text className="ml-2 text-white font-bold text-[14px]">
            View upload rules
          </Text>
        </Pressable>
        <Pressable
          onPress={onClose}
          className="w-full items-center py-3.5 rounded-2xl mt-2"
          style={{ borderWidth: 1, borderColor: LINE }}
        >
          <Text className="font-bold text-[14px]" style={{ color: INK }}>
            Close
          </Text>
        </Pressable>
      </View>
    </View>
  );

  if (inline) return <View style={StyleSheet.absoluteFill}>{card}</View>;

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {card}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
});
