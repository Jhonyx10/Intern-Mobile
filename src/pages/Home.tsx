import {
  Text,
  View,
  ActivityIndicator,
  ScrollView,
  Pressable,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  PermissionsAndroid,
} from 'react-native';
import { useState } from 'react';
import {
  CalendarDays,
  Send,
  X,
  Bell,
  ClipboardList,
  ChevronRight,
  ScanFace,
  ShieldAlert,
  WifiOff,
  CloudOff,
  RefreshCw,
} from 'lucide-react-native';
import Animated, { FadeInUp } from 'react-native-reanimated';
import Geolocation from '@react-native-community/geolocation';
import DateTimePicker from '@react-native-community/datetimepicker';
import {
  useDashboard,
  useRequestCompany,
  useRequestSchedule,
} from '../util/queries/dashboard';
import { useNavigation, NavigationProp } from '@react-navigation/native';
import { RootStackParamList } from '../components/Navigation';
import {
  useNotifications,
  useMarkNotificationsSeen,
  useMarkReviewAlertsSeen,
} from '../util/queries/notifications';
import { useMyEvaluations } from '../util/queries/evaluation';
import { useTimeStatus, useEnrollFace } from '../util/queries/timelog';
import FaceEnrollModal from '../components/modal/FaceEnrollModal';

import { useUser } from '../util/queries/auth';
import { useToast } from '../components/ToastProvider';
import ScreenHeader from '../components/ScreenHeader';
import InternshipCompletedCard from '../components/InternshipCompletedCard';
import {
  PAGE_BG,
  LINE,
  INK,
  MUTED,
  Section,
  Panel,
  DetailRow,
  Stat,
} from '../components/ScreenKit';

function withAlpha(hex: string, alpha: string) {
  return `${hex}${alpha}`;
}

function formatTime(date: Date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(
    date.getMinutes(),
  ).padStart(2, '0')}`;
}

function formatTimeDisplay(time24: string) {
  if (!time24) return '';
  const [hoursStr, minutes] = time24.split(':');
  const hours = parseInt(hoursStr, 10);
  const period = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${minutes} ${period}`;
}

// "05:00 PM" or "17:00" -> "17:00"
function to24h(value?: string | null) {
  if (!value) return '';
  const m = value.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return '';
  let h = parseInt(m[1], 10);
  const mer = m[3]?.toUpperCase();
  if (mer === 'PM' && h < 12) h += 12;
  if (mer === 'AM' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

async function requestLocationPermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    try {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
        {
          title: 'Location Permission Required',
          message:
            'This app needs access to your location to map your OJT company request.',
          buttonNeutral: 'Ask Me Later',
          buttonNegative: 'Cancel',
          buttonPositive: 'OK',
        },
      );
      return granted === PermissionsAndroid.RESULTS.GRANTED;
    } catch (err) {
      console.warn('Permission error:', err);
      return false;
    }
  }
  return true;
}

type EnrollError = { title: string; message: string };

// Turns whatever the server (or the network) returned into a title + message
// the intern can read on the Face Enrollment Required page.
function toEnrollError(err: any): EnrollError {
  // Some axios interceptors unwrap the error, so also accept { status, data } on the error itself.
  const response =
    err?.response ??
    (err?.status || err?.data ? { status: err.status, data: err.data } : null);

  if (!response) {
    const isNetwork =
      err?.code === 'ERR_NETWORK' ||
      err?.code === 'ECONNABORTED' ||
      err?.message === 'Network Error' ||
      /timeout/i.test(err?.message ?? '');

    if (isNetwork) {
      return {
        title: 'No Connection',
        message:
          'We could not reach the server. Check your Wi-Fi or mobile data, then try again.',
      };
    }

    // Not a network problem and no server response: show what we actually got
    return {
      title: 'Enrollment Failed',
      message: err?.message ?? 'Face enrollment failed. Please try again.',
    };
  }

  const status: number | undefined = response.status;
  // data can be a string (HTML error page) or an object
  const data =
    typeof response.data === 'object' && response.data !== null
      ? response.data
      : {};
  const code: string | undefined = data.code;
  const serverMessage: string | undefined =
    data.errors?.image?.[0] ?? data.message;

  if (code === 'FACE_ENROLLED_ON_INACTIVE_ACCOUNT') {
    return {
      title: 'Face Linked to a Previous Account',
      message:
        serverMessage ??
        'This face is linked to a previous account. Please contact your coordinator.',
    };
  }

  if (code === 'FACE_ALREADY_ENROLLED') {
    return {
      title: 'Face Already Enrolled',
      message:
        'This face is already enrolled to another account. If you think this is a mistake, please contact your coordinator.',
    };
  }

  if (code === 'FACE_ALREADY_ENROLLED_SELF') {
    return {
      title: 'Already Enrolled',
      message:
        serverMessage ??
        'Your face is already enrolled. Please close the app and open it again.',
    };
  }

  if (status === 422 && data.errors?.image) {
    return {
      title: 'Photo Not Accepted',
      message: serverMessage ?? 'Please take a clearer photo and try again.',
    };
  }

  if (status && status >= 500) {
    return {
      title: 'Service Unavailable',
      message:
        serverMessage ??
        'The face recognition service is not available right now. Please try again in a moment.',
    };
  }

  return {
    title: 'Enrollment Failed',
    message:
      serverMessage ??
      err?.message ??
      'Face enrollment failed. Please try again.',
  };
}

export default function Home() {
  const {
    data: dashboard,
    isLoading,
    isError,
    isFetching,
    error,
    refetch,
  } = useDashboard();
  const { data: userData } = useUser();
  const { mutateAsync: requestCompany, isPending: isSubmittingRequest } =
    useRequestCompany();
  const { mutateAsync: requestSchedule, isPending: isSubmittingSchedule } =
    useRequestSchedule();
  const { showToast } = useToast();
  const themeColor = userData?.settings?.theme_color || '#1D4ED8';
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();

  const { data: timeStatus } = useTimeStatus();
  const { mutateAsync: enrollFace, isPending: isEnrolling } = useEnrollFace();

  const isCompleted = Boolean((dashboard as any)?.is_completed);

  // A finished intern is never held at the face enrollment gate
  const faceNotEnrolled =
    !isCompleted && timeStatus && !timeStatus.face_enrolled;
  const [startFaceEnroll, setStartFaceEnroll] = useState(false);
  const [enrollError, setEnrollError] = useState<EnrollError | null>(null);

  const wasRejected = Boolean((timeStatus as any)?.face_rejected);
  const rejectionReason: string | undefined = (timeStatus as any)
    ?.face_rejection_reason;

const handleEnroll = async (imageUri: string) => {
  setStartFaceEnroll(false);
  setEnrollError(null);

  try {
    await enrollFace({ image: imageUri });
    showToast('Face enrolled successfully!', 'success');
  } catch (err: any) {
    // TEMP: remove once the banner shows correctly
    console.log(
      'ENROLL ERR',
      err?.response?.status ?? err?.status,
      JSON.stringify(err?.response?.data ?? err?.data),
      err?.message,
    );
    setEnrollError(toEnrollError(err));
  }
};

  // Notification Hooks
  // (the unread badge on the header bell is handled inside <NotificationBell />)
  const { data: notificationsData, refetch: refetchNotifications } =
    useNotifications();
  const { mutateAsync: markSeen } = useMarkNotificationsSeen();
  const { mutateAsync: markReviewSeen } = useMarkReviewAlertsSeen();
  const [isNotificationModalOpen, setIsNotificationModalOpen] = useState(false);

  // Evaluation Hooks
  const { data: evaluations } = useMyEvaluations();
  const pendingEvaluationsCount =
    evaluations?.filter(e => e.status === 'pending').length || 0;

  const handleOpenNotifications = async () => {
    setIsNotificationModalOpen(true);
    try {
      if (notificationsData?.unread_count) {
        await Promise.all([markSeen(), markReviewSeen()]);
        refetchNotifications();
      }
    } catch (e) {
      console.error('Failed to mark notifications as seen', e);
    }
  };

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [companyName, setCompanyName] = useState('');
  const [companyAddress, setCompanyAddress] = useState('');

  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [isFetchingLocation, setIsFetchingLocation] = useState(false);

  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [reqStartDate, setReqStartDate] = useState('');
  const [reqTimeIn, setReqTimeIn] = useState('');
  const [reqHoursPerDay, setReqHoursPerDay] = useState('');
  const [reqDaysPerWeek, setReqDaysPerWeek] = useState('');
  const [reqReason, setReqReason] = useState('');

  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimeInPicker, setShowTimeInPicker] = useState(false);

  const onDateChange = (event: any, selectedDate?: Date) => {
    setShowDatePicker(Platform.OS === 'ios');
    if (selectedDate && event.type === 'set') {
      const d = selectedDate;
      const formatted = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
        2,
        '0',
      )}-${String(d.getDate()).padStart(2, '0')}`;
      setReqStartDate(formatted);
    } else if (event.type === 'dismissed') {
      setShowDatePicker(false);
    }
  };

  const onTimeInChange = (event: any, selectedTime?: Date) => {
    setShowTimeInPicker(Platform.OS === 'ios');
    if (selectedTime && event.type === 'set') {
      setReqTimeIn(formatTime(selectedTime));
    } else if (event.type === 'dismissed') {
      setShowTimeInPicker(false);
    }
  };

  if (isLoading) {
    return (
      <View
        className="flex-1 items-center justify-center"
        style={{ backgroundColor: PAGE_BG }}
      >
        <ActivityIndicator size="large" color={themeColor} />
      </View>
    );
  }

  if (isError || !dashboard) {
    // No response from the server at all means the phone is offline or the server is unreachable
    const isNetworkError = !(error as any)?.response;

    const ErrorIcon = isNetworkError ? WifiOff : CloudOff;
    const errorTitle = isNetworkError
      ? 'No internet connection'
      : 'Something went wrong';
    const errorMessage = isNetworkError
      ? "We couldn't reach the server. Check your Wi-Fi or mobile data, then try again."
      : "We couldn't load your dashboard right now. Please try again in a moment.";

    return (
      <View
        className="flex-1 items-center justify-center px-6"
        style={{ backgroundColor: PAGE_BG }}
      >
        <Animated.View
          entering={FadeInUp.duration(500).springify()}
          className="w-full items-center"
          style={{
            maxWidth: 380,
            borderRadius: 24,
            backgroundColor: '#fff',
            paddingHorizontal: 24,
            paddingTop: 32,
            paddingBottom: 24,
            borderWidth: 1,
            borderColor: LINE,
            shadowColor: '#0F172A',
            shadowOpacity: 0.08,
            shadowRadius: 18,
            shadowOffset: { width: 0, height: 8 },
            elevation: 4,
          }}
        >
          {/* Icon with a soft halo */}
          <View
            className="items-center justify-center rounded-full"
            style={{
              width: 96,
              height: 96,
              backgroundColor: withAlpha(themeColor, '12'),
            }}
          >
            <View
              className="items-center justify-center rounded-full"
              style={{
                width: 68,
                height: 68,
                backgroundColor: withAlpha(themeColor, '1F'),
              }}
            >
              <ErrorIcon color={themeColor} size={32} strokeWidth={2} />
            </View>
          </View>

          <Text
            className="text-[18px] font-bold mt-6 text-center"
            style={{ color: INK }}
          >
            {errorTitle}
          </Text>
          <Text
            className="text-[14px] mt-2 text-center leading-5"
            style={{ color: MUTED }}
          >
            {errorMessage}
          </Text>

          <Pressable
            onPress={() => refetch()}
            disabled={isFetching}
            className="mt-7 w-full flex-row items-center justify-center rounded-2xl py-3.5"
            style={{
              backgroundColor: themeColor,
              opacity: isFetching ? 0.7 : 1,
            }}
          >
            {isFetching ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <>
                <RefreshCw color="#fff" size={16} strokeWidth={2.2} />
                <Text className="text-white font-bold text-[14px] ml-2">
                  Try again
                </Text>
              </>
            )}
          </Pressable>

          {isNetworkError && (
            <Text
              className="text-[12px] mt-4 text-center leading-5"
              style={{ color: MUTED }}
            >
              You can still record a time in or out from the Time logs tab.
              Offline shifts are saved on your device.
            </Text>
          )}
        </Animated.View>
      </View>
    );
  }

  const {
    student,
    course,
    company,
    supervisor,
    progress,
    placement_status,
    removal_reason,
  } = dashboard;
  const fullName = student?.full_name || 'Intern';
  const isRemoved = !isCompleted && placement_status === 'removed';
  const isUnassigned =
    !isCompleted &&
    (placement_status === 'unassigned' || !company || !company.name);
  const percent = Math.min(100, Math.max(0, progress?.percent_complete ?? 0));
  // The intern can't choose this. It always follows the company schedule.
  const companyTimeOut = to24h(progress?.schedule?.time_out);

  const placementLabel = isCompleted
    ? 'Completed'
    : isRemoved
    ? 'Removed'
    : isUnassigned
    ? 'Not placed yet'
    : 'Placed';
  const placementColor = isCompleted
    ? '#059669'
    : isRemoved
    ? '#DC2626'
    : isUnassigned
    ? '#D97706'
    : '#059669';

  const handleOpenModal = async () => {
    if (isCompleted) return;
    setIsModalOpen(true);
    setLatitude(null);
    setLongitude(null);

    const hasPermission = await requestLocationPermission();
    if (!hasPermission) return;

    setIsFetchingLocation(true);
    try {
      Geolocation.getCurrentPosition(
        (position: { coords: { latitude: number; longitude: number } }) => {
          setLatitude(position.coords.latitude);
          setLongitude(position.coords.longitude);
          setIsFetchingLocation(false);
        },
        (error: any) => {
          console.warn('Background location fetch warning:', error);
          setIsFetchingLocation(false);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
      );
    } catch (e) {
      setIsFetchingLocation(false);
    }
  };

  const handleRequestSubmit = async () => {
    if (isCompleted) return;

    if (!companyName.trim() || !companyAddress.trim()) {
      showToast('Please enter both the company name and address.', 'error');
      return;
    }

    if (latitude === null || longitude === null) {
      showToast(
        'Still getting your precise location. Please wait a moment and try again.',
        'info',
      );
      return;
    }

    try {
      await requestCompany({
        name: companyName.trim(),
        address: companyAddress.trim(),
        latitude,
        longitude,
      });

      setIsModalOpen(false);
      setCompanyName('');
      setCompanyAddress('');
      setLatitude(null);
      setLongitude(null);
      showToast('Company request submitted to your coordinator.', 'success');
      refetch();
    } catch (e: any) {
      const msg =
        e?.response?.data?.message ||
        'Failed to submit company request. Please try again.';
      showToast(msg, 'error');
    }
  };

  const handleScheduleSubmit = async () => {
    if (isCompleted) return;

    if (!reqStartDate.trim() || !reqTimeIn.trim()) {
      showToast('Please enter Start Date and Time In.', 'error');
      return;
    }

    if (!companyTimeOut) {
      showToast(
        'Your company has no time out set yet, so you can’t request a schedule.',
        'error',
      );
      return;
    }

    if (reqTimeIn >= companyTimeOut) {
      showToast(
        `Time In must be earlier than your company’s time out (${formatTimeDisplay(
          companyTimeOut,
        )}).`,
        'error',
      );
      return;
    }

    try {
      await requestSchedule({
        start_date: reqStartDate.trim(),
        time_in: reqTimeIn.trim(),
        time_out: companyTimeOut,
        hours_per_day: reqHoursPerDay ? parseFloat(reqHoursPerDay) : null,
        days_per_week: reqDaysPerWeek ? parseInt(reqDaysPerWeek, 10) : null,
        reason: reqReason.trim() || null,
      });

      setIsScheduleModalOpen(false);
      setReqStartDate('');
      setReqTimeIn('');
      setReqHoursPerDay('');
      setReqDaysPerWeek('');
      setReqReason('');
      showToast('Schedule request submitted to your coordinator.', 'success');
      refetch();
    } catch (e: any) {
      const msg =
        e?.response?.data?.message ||
        'Failed to submit schedule request. Please try again.';
      showToast(msg, 'error');
    }
  };

  const canRequestSchedule =
    !isCompleted &&
    !isUnassigned &&
    !isRemoved &&
    progress?.schedule?.source !== 'approved_ojt_schedule';

  return (
    <>
      <ScrollView
        style={{ flex: 1, backgroundColor: PAGE_BG }}
        contentContainerStyle={{ paddingBottom: 106 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Header: who you are + the notification bell */}
        <ScreenHeader
          title={fullName}
          subtitle={
            <View className="flex-row items-center mt-1.5">
              <Text
                className="text-[13px]"
                style={{ color: 'rgba(255,255,255,0.8)' }}
              >
                {student?.section ?? 'N/A'}
              </Text>
              <View
                className="mx-2 rounded-full"
                style={{
                  width: 3,
                  height: 3,
                  backgroundColor: 'rgba(255,255,255,0.55)',
                }}
              />
              <Text
                className="text-[13px]"
                style={{ color: 'rgba(255,255,255,0.8)' }}
              >
                {course?.code ?? 'N/A'}
              </Text>
            </View>
          }
        />

        <View className="px-5">
          {/* Progress: the one thing this screen is about. It floats over the header. */}
          <Animated.View
            entering={FadeInUp.duration(500).delay(200).springify()}
            style={{
              marginTop: -56,
              borderRadius: 14,
              backgroundColor: '#fff',
              shadowColor: '#0F172A',
              shadowOpacity: 0.1,
              shadowRadius: 18,
              shadowOffset: { width: 0, height: 8 },
              elevation: 5,
            }}
          >
            <Panel>
              <View className="p-5">
                <Text
                  className="text-[14px] font-semibold mb-3"
                  style={{ color: INK }}
                >
                  OJT progress
                </Text>

                <View className="flex-row items-end justify-between">
                  <View>
                    <Text
                      style={{
                        color: themeColor,
                        fontSize: 40,
                        lineHeight: 44,
                        fontWeight: '700',
                      }}
                    >
                      {percent}%
                    </Text>
                    <Text
                      className="text-[13px] mt-0.5"
                      style={{ color: MUTED }}
                    >
                      of required hours completed
                    </Text>
                  </View>
                  <View className="items-end">
                    <Text
                      className="text-[17px] font-bold"
                      style={{ color: INK }}
                    >
                      {progress?.rendered_hours ?? 0} /{' '}
                      {progress?.required_hours ?? 0}
                    </Text>
                    <Text
                      className="text-[12px] mt-0.5"
                      style={{ color: MUTED }}
                    >
                      hours
                    </Text>
                  </View>
                </View>

                <View
                  className="mt-4 rounded-full overflow-hidden"
                  style={{ height: 8, backgroundColor: '#EEF1F5' }}
                >
                  <View
                    className="h-full rounded-full"
                    style={{
                      width: `${percent}%`,
                      backgroundColor: themeColor,
                    }}
                  />
                </View>

                <View
                  className="flex-row mt-5 pt-4"
                  style={{ borderTopWidth: 1, borderTopColor: LINE }}
                >
                  <Stat
                    label="Rendered"
                    value={`${progress?.rendered_hours ?? 0} hrs`}
                  />
                  <Stat
                    label="Remaining"
                    value={`${progress?.remaining_hours ?? 0} hrs`}
                    divider
                  />
                  <Stat
                    label="Time logs"
                    value={`${progress?.time_log_count ?? 0}`}
                    divider
                  />
                </View>
              </View>
            </Panel>
          </Animated.View>

          {/* Notices */}
          {isCompleted && (
            <InternshipCompletedCard
              className="mt-4"
              message="You've completed all your required OJT hours. Requests and submissions are now closed."
            />
          )}

          {isRemoved && (
            <Animated.View
              entering={FadeInUp.duration(500).delay(280).springify()}
              className="mt-4"
            >
              <Panel accent="#DC2626">
                <View className="p-4">
                  <Text
                    className="text-[14px] font-semibold"
                    style={{ color: '#B91C1C' }}
                  >
                    Removed from your placement
                  </Text>
                  <Text
                    className="text-[13px] mt-1.5 leading-5"
                    style={{ color: '#334155' }}
                  >
                    You were removed from{' '}
                    <Text className="font-bold">
                      {company?.name ?? 'your company'}
                    </Text>
                    .
                  </Text>
                  {removal_reason && (
                    <Text
                      className="text-[13px] mt-1.5 leading-5"
                      style={{ color: MUTED }}
                    >
                      Reason: {removal_reason}
                    </Text>
                  )}
                  <Text
                    className="text-[12px] mt-2.5 leading-5"
                    style={{ color: MUTED }}
                  >
                    Contact your coordinator if this is a mistake, or request a
                    new company below.
                  </Text>
                </View>
              </Panel>
            </Animated.View>
          )}

          {!isCompleted && pendingEvaluationsCount > 0 && (
            <Animated.View
              entering={FadeInUp.duration(500).delay(280).springify()}
            >
              <Pressable
                onPress={() => navigation.navigate('MyEvaluation')}
                className="mt-4"
              >
                <Panel accent={themeColor}>
                  <View className="flex-row items-center p-4">
                    <View
                      className="items-center justify-center rounded-full"
                      style={{
                        width: 38,
                        height: 38,
                        backgroundColor: withAlpha(themeColor, '14'),
                      }}
                    >
                      <ClipboardList
                        color={themeColor}
                        size={18}
                        strokeWidth={2}
                      />
                    </View>
                    <View className="flex-1 mx-3">
                      <Text
                        className="text-[14px] font-semibold"
                        style={{ color: INK }}
                      >
                        {pendingEvaluationsCount === 1
                          ? '1 evaluation to complete'
                          : `${pendingEvaluationsCount} evaluations to complete`}
                      </Text>
                      <Text
                        className="text-[12px] mt-0.5"
                        style={{ color: MUTED }}
                      >
                        Tap to review and respond
                      </Text>
                    </View>
                    <ChevronRight color="#94A3B8" size={18} />
                  </View>
                </Panel>
              </Pressable>
            </Animated.View>
          )}

          {/* Schedule */}
          <Section
            title="Schedule"
            entering={FadeInUp.duration(500).delay(350).springify()}
          >
            <Panel>
              <DetailRow
                label="Daily hours"
                value={
                  progress?.schedule
                    ? `${progress.schedule.time_in} – ${progress.schedule.time_out} (${progress.schedule.hours_per_day} hrs)`
                    : 'Not assigned'
                }
              />
              <DetailRow
                label="Break"
                value={
                  progress?.schedule
                    ? progress.schedule.break_out && progress.schedule.break_in
                      ? `${progress.schedule.break_out} – ${progress.schedule.break_in}`
                      : 'No break'
                    : 'Not assigned'
                }
              />
              <DetailRow
                label="Days per week"
                value={
                  progress?.schedule
                    ? `${progress.schedule.days_per_week} days`
                    : 'Not assigned'
                }
              />
              <DetailRow
                label={isCompleted ? 'Completed on' : 'Estimated completion'}
                value={
                  isCompleted
                    ? (progress as any)?.completed_at ?? 'N/A'
                    : progress?.estimated_end_date
                    ? `${progress.estimated_end_date}${
                        progress.estimated_end_is_approximate
                          ? ' (approx.)'
                          : ''
                      }`
                    : 'N/A'
                }
                last={!canRequestSchedule}
              />

              {canRequestSchedule && (
                <Pressable
                  onPress={() => setIsScheduleModalOpen(true)}
                  className="flex-row items-center justify-center py-3.5"
                  style={{ borderTopWidth: 1, borderTopColor: LINE }}
                >
                  <CalendarDays color={themeColor} size={16} strokeWidth={2} />
                  <Text
                    className="font-semibold text-[14px] ml-2"
                    style={{ color: themeColor }}
                  >
                    Request a schedule
                  </Text>
                </Pressable>
              )}
            </Panel>
          </Section>

          {/* Company */}
          <Section
            title="Company"
            entering={FadeInUp.duration(500).delay(500).springify()}
          >
            <Panel>
              <DetailRow
                label="Status"
                value={placementLabel}
                valueColor={placementColor}
                dotColor={placementColor}
              />
              <DetailRow
                label="Company"
                value={company?.name || 'Unassigned'}
              />
              {supervisor?.name && (
                <DetailRow
                  label="Supervisor"
                  value={
                    supervisor.position_title
                      ? `${supervisor.name} (${supervisor.position_title})`
                      : supervisor.name
                  }
                />
              )}
              <DetailRow
                label="Geofence radius"
                value={
                  company?.radius_meters ? `${company.radius_meters} m` : 'N/A'
                }
                last
              />
            </Panel>

            {(isUnassigned || isRemoved) && (
              <Pressable
                onPress={handleOpenModal}
                className="mt-3 flex-row items-center justify-center rounded-xl py-3.5"
                style={{ backgroundColor: themeColor }}
              >
                <Send color="#fff" size={16} strokeWidth={2} />
                <Text className="font-semibold text-[14px] ml-2 text-white">
                  Request a company
                </Text>
              </Pressable>
            )}
          </Section>
        </View>
      </ScrollView>

      {/* Request Company Modal */}
      <Modal
        visible={!isCompleted && isModalOpen}
        animationType="slide"
        transparent
        statusBarTranslucent
        onRequestClose={() => setIsModalOpen(false)}
      >
        <KeyboardAvoidingView behavior="padding" className="flex-1">
          <View className="flex-1 justify-end">
            <Pressable
              className="absolute inset-0 bg-black/50"
              onPress={() => setIsModalOpen(false)}
            />
            <View
              className="bg-white rounded-t-3xl p-6"
              style={{ maxHeight: '80%' }}
            >
              <ScrollView
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                <View className="flex-row justify-between items-center mb-4">
                  <Text className="text-lg font-bold text-slate-900">
                    Request Company Assignment
                  </Text>
                  <Pressable
                    onPress={() => setIsModalOpen(false)}
                    className="p-1"
                  >
                    <X size={20} color="#64748B" />
                  </Pressable>
                </View>

                <Text className="text-xs text-slate-500 mb-4 leading-5">
                  If your host training company is not listed or assigned yet,
                  submit the company details below for coordinator approval.
                </Text>

                <View className="mb-4">
                  <Text className="text-xs font-semibold text-slate-700 mb-1">
                    Company Name
                  </Text>
                  <TextInput
                    className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-slate-800 text-sm"
                    placeholder="e.g. Lagoon Tech Partners"
                    placeholderTextColor="#94A3B8"
                    value={companyName}
                    onChangeText={setCompanyName}
                  />
                </View>
                <View className="mb-6">
                  <Text className="text-xs font-semibold text-slate-700 mb-1">
                    Company Address
                  </Text>
                  <TextInput
                    className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-slate-800 text-sm"
                    placeholder="e.g. Poblacion, El Salvador City"
                    placeholderTextColor="#94A3B8"
                    value={companyAddress}
                    onChangeText={setCompanyAddress}
                    multiline
                    numberOfLines={2}
                  />
                </View>

                <Pressable
                  onPress={handleRequestSubmit}
                  disabled={isSubmittingRequest || isFetchingLocation}
                  className="rounded-2xl py-3.5 items-center justify-center flex-row"
                  style={{
                    backgroundColor: themeColor,
                    opacity:
                      isSubmittingRequest || isFetchingLocation ? 0.7 : 1,
                  }}
                >
                  {isSubmittingRequest ? (
                    <ActivityIndicator color="#fff" />
                  ) : isFetchingLocation ? (
                    <Text className="text-white font-bold text-sm">
                      Acquiring Location...
                    </Text>
                  ) : (
                    <>
                      <Send color="#fff" size={16} />
                      <Text className="text-white font-bold text-sm ml-2">
                        Submit Request
                      </Text>
                    </>
                  )}
                </Pressable>
              </ScrollView>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Request Schedule Modal */}
      <Modal
        visible={!isCompleted && isScheduleModalOpen}
        animationType="slide"
        transparent
        statusBarTranslucent
        onRequestClose={() => setIsScheduleModalOpen(false)}
      >
        <KeyboardAvoidingView behavior="padding" className="flex-1">
          <View className="flex-1 justify-end">
            <Pressable
              className="absolute inset-0 bg-black/50"
              onPress={() => setIsScheduleModalOpen(false)}
            />
            <View
              className="bg-white rounded-t-3xl p-6"
              style={{ maxHeight: '80%' }}
            >
              <ScrollView
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                <View className="flex-row justify-between items-center mb-4">
                  <Text className="text-lg font-bold text-slate-900">
                    Request Schedule
                  </Text>
                  <Pressable
                    onPress={() => setIsScheduleModalOpen(false)}
                    className="p-1"
                  >
                    <X size={20} color="#64748B" />
                  </Pressable>
                </View>

                <Text className="text-xs text-slate-500 mb-4 leading-5">
                  Propose a new schedule for your internship. This will be sent
                  to your coordinator for approval.
                </Text>

                <View className="mb-4">
                  <Text className="text-xs font-semibold text-slate-700 mb-1">
                    Start Date (YYYY-MM-DD)*
                  </Text>
                  <Pressable
                    onPress={() => setShowDatePicker(true)}
                    className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3"
                  >
                    <Text
                      className={
                        reqStartDate
                          ? 'text-slate-800 text-sm'
                          : 'text-[#94A3B8] text-sm'
                      }
                    >
                      {reqStartDate || 'Select a date'}
                    </Text>
                  </Pressable>
                  {showDatePicker && (
                    <DateTimePicker
                      value={reqStartDate ? new Date(reqStartDate) : new Date()}
                      mode="date"
                      display="default"
                      onChange={onDateChange}
                    />
                  )}
                </View>

                <View className="flex-row mb-4">
                  <View className="flex-1 mr-2">
                    <Text className="text-xs font-semibold text-slate-700 mb-1">
                      Time In*
                    </Text>
                    <Pressable
                      onPress={() => setShowTimeInPicker(true)}
                      className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3"
                    >
                      <Text
                        className={
                          reqTimeIn
                            ? 'text-slate-800 text-sm'
                            : 'text-[#94A3B8] text-sm'
                        }
                      >
                        {reqTimeIn
                          ? formatTimeDisplay(reqTimeIn)
                          : 'Select time'}
                      </Text>
                    </Pressable>
                    {showTimeInPicker && (
                      <DateTimePicker
                        value={new Date()}
                        mode="time"
                        is24Hour
                        display="default"
                        onChange={onTimeInChange}
                      />
                    )}
                  </View>
                  <View className="flex-1 ml-2">
                    <Text className="text-xs font-semibold text-slate-700 mb-1">
                      Time Out
                    </Text>
                    <View className="bg-slate-100 border border-slate-200 rounded-xl px-4 py-3">
                      <Text className="text-slate-500 text-sm">
                        {companyTimeOut
                          ? formatTimeDisplay(companyTimeOut)
                          : 'Not set'}
                      </Text>
                    </View>
                    <Text className="text-[11px] text-slate-400 mt-1">
                      Set by your company
                    </Text>
                  </View>
                </View>
                <View className="mb-6">
                  <Text className="text-xs font-semibold text-slate-700 mb-1">
                    Reason (Optional)
                  </Text>
                  <TextInput
                    className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-slate-800 text-sm"
                    placeholder="Reason for schedule request..."
                    placeholderTextColor="#94A3B8"
                    value={reqReason}
                    onChangeText={setReqReason}
                    multiline
                    numberOfLines={2}
                  />
                </View>

                <Pressable
                  onPress={handleScheduleSubmit}
                  disabled={isSubmittingSchedule || !companyTimeOut}
                  className="rounded-2xl py-3.5 items-center justify-center flex-row"
                  style={{
                    backgroundColor: themeColor,
                    opacity: isSubmittingSchedule ? 0.7 : 1,
                  }}
                >
                  {isSubmittingSchedule ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <>
                      <Send color="#fff" size={16} />
                      <Text className="text-white font-bold text-sm ml-2">
                        Submit Schedule Request
                      </Text>
                    </>
                  )}
                </Pressable>
              </ScrollView>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Notification Modal */}
      <Modal
        visible={isNotificationModalOpen}
        animationType="slide"
        transparent
        statusBarTranslucent
        onRequestClose={() => setIsNotificationModalOpen(false)}
      >
        <View className="flex-1 justify-end">
          <Pressable
            className="absolute inset-0 bg-black/50"
            onPress={() => setIsNotificationModalOpen(false)}
          />
          <View
            className="bg-white rounded-t-3xl p-6"
            style={{ maxHeight: '80%', minHeight: '50%' }}
          >
            <View className="flex-row justify-between items-center mb-6">
              <Text className="text-lg font-bold text-slate-900">
                Notifications
              </Text>
              <Pressable
                onPress={() => setIsNotificationModalOpen(false)}
                className="p-1"
              >
                <X size={20} color="#64748B" />
              </Pressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              {!notificationsData?.notifications ||
              notificationsData.notifications.length === 0 ? (
                <View className="items-center justify-center py-10 mt-10">
                  <View
                    className="items-center justify-center rounded-full mb-3"
                    style={{
                      width: 48,
                      height: 48,
                      backgroundColor: '#F1F5F9',
                    }}
                  >
                    <Bell color="#94A3B8" size={24} />
                  </View>
                  <Text className="text-slate-500 text-sm">
                    No new notifications
                  </Text>
                </View>
              ) : (
                notificationsData.notifications.map((notif: any, i: number) => (
                  <View
                    key={notif.id + '_' + i}
                    className={
                      'flex-row items-start mb-4 pb-4 border-b border-slate-100 ' +
                      (notif.is_new ? 'bg-slate-50/50 -mx-6 px-6 pt-3' : '')
                    }
                  >
                    <View
                      className="items-center justify-center rounded-full mt-1 mr-3"
                      style={{
                        width: 32,
                        height: 32,
                        backgroundColor: withAlpha(themeColor, '12'),
                      }}
                    >
                      <Bell color={themeColor} size={16} />
                    </View>
                    <View className="flex-1">
                      <Text
                        className={
                          'text-[14px] ' +
                          (notif.is_new
                            ? 'font-semibold text-slate-900'
                            : 'font-medium text-slate-800')
                        }
                      >
                        {notif.title}
                      </Text>
                      <Text className="text-[12px] text-slate-500 mt-1">
                        {notif.message}
                      </Text>
                      {notif.deadline_at && (
                        <Text className="text-[11px] text-slate-400 mt-1.5 uppercase font-medium tracking-wide">
                          Deadline:{' '}
                          {new Date(notif.deadline_at).toLocaleDateString()}
                        </Text>
                      )}
                    </View>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Face Enrollment Gate (Overrides Home entirely if not enrolled) */}
      {faceNotEnrolled && (
        <Modal
          visible
          animationType="fade"
          statusBarTranslucent
          onRequestClose={() => {}}
        >
          <View style={{ flex: 1, backgroundColor: '#F8FAFC' }}>
            <View
              style={{
                paddingTop: 60,
                paddingBottom: 24,
                paddingHorizontal: 24,
                backgroundColor: themeColor,
                borderBottomLeftRadius: 36,
                borderBottomRightRadius: 36,
              }}
            >
              <Text style={{ color: '#fff', fontSize: 22, fontWeight: 'bold' }}>
                Face Enrollment Required
              </Text>
              <Text
                style={{
                  color: 'rgba(255,255,255,0.7)',
                  fontSize: 13,
                  marginTop: 4,
                }}
              >
                You must complete face enrollment before using the app.
              </Text>
            </View>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{
                alignItems: 'center',
                padding: 24,
                paddingTop: 64,
              }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View
                className="items-center justify-center rounded-full bg-slate-100 mb-6"
                style={{ width: 80, height: 80 }}
              >
                <ScanFace color={themeColor} size={40} />
              </View>

              {/* Earlier rejection by the coordinator */}
              {wasRejected && !enrollError && !isEnrolling && (
                <View
                  className="w-full rounded-2xl p-4 mb-6 flex-row items-start"
                  style={{
                    backgroundColor: '#FEF2F2',
                    borderWidth: 1,
                    borderColor: '#FCA5A5',
                  }}
                >
                  <ShieldAlert
                    color="#DC2626"
                    size={20}
                    style={{ marginTop: 2 }}
                  />
                  <View className="flex-1 ml-3">
                    <Text className="text-[14px] font-bold text-red-700">
                      Your face enrollment was rejected
                    </Text>
                    <Text className="text-[13px] text-red-600 mt-1 leading-5">
                      {rejectionReason ??
                        'Please enroll again with a clear photo of your face.'}
                    </Text>
                  </View>
                </View>
              )}

              {/* Something failed during this attempt */}
              {enrollError && !isEnrolling && (
                <View
                  className="w-full rounded-2xl p-4 mb-6 flex-row items-start"
                  style={{
                    backgroundColor: '#FEF2F2',
                    borderWidth: 1,
                    borderColor: '#FCA5A5',
                  }}
                >
                  <ShieldAlert
                    color="#DC2626"
                    size={20}
                    style={{ marginTop: 2 }}
                  />
                  <View className="flex-1 ml-3">
                    <Text className="text-[14px] font-bold text-red-700">
                      {enrollError.title}
                    </Text>
                    <Text className="text-[13px] text-red-600 mt-1 leading-5">
                      {enrollError.message}
                    </Text>
                  </View>
                </View>
              )}

              {/* The photo is being verified (the camera has already closed) */}
              {isEnrolling && (
                <View
                  className="w-full rounded-2xl p-4 mb-6 flex-row items-center"
                  style={{
                    backgroundColor: withAlpha(themeColor, '12'),
                    borderWidth: 1,
                    borderColor: withAlpha(themeColor, '33'),
                  }}
                >
                  <ActivityIndicator color={themeColor} />
                  <View className="flex-1 ml-3">
                    <Text
                      className="text-[14px] font-bold"
                      style={{ color: INK }}
                    >
                      Verifying your face...
                    </Text>
                    <Text
                      className="text-[12px] mt-0.5 leading-5"
                      style={{ color: MUTED }}
                    >
                      This can take a few seconds. Please keep the app open.
                    </Text>
                  </View>
                </View>
              )}

              <Text
                style={{
                  fontSize: 15,
                  color: '#475569',
                  textAlign: 'center',
                  lineHeight: 24,
                  marginBottom: 32,
                }}
              >
                Your face ID is required for time tracking and identity
                verification. Please enroll your face to continue using the
                application.
              </Text>

              <Pressable
                onPress={() => {
                  setEnrollError(null);
                  setStartFaceEnroll(true);
                }}
                disabled={isEnrolling}
                className="w-full rounded-2xl py-4 items-center"
                style={{
                  backgroundColor: themeColor,
                  opacity: isEnrolling ? 0.6 : 1,
                }}
              >
                <Text className="text-white font-bold text-base">
                  {isEnrolling
                    ? 'Verifying...'
                    : enrollError
                    ? 'Try Again'
                    : 'Start Face Enrollment'}
                </Text>
              </Pressable>

              <FaceEnrollModal
                visible={startFaceEnroll}
                onEnroll={handleEnroll}
                onError={message => {
                  setStartFaceEnroll(false);
                  setEnrollError({
                    title: 'Could not capture photo',
                    message,
                  });
                }}
                isEnrolling={isEnrolling}
                themeColor={themeColor}
                title="Face Enrollment"
                captureLabel="Enroll My Face"
                onClose={() => setStartFaceEnroll(false)}
              />
            </ScrollView>
          </View>
        </Modal>
      )}
    </>
  );
}
