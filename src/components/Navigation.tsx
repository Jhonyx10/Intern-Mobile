import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { ActivityIndicator, View } from 'react-native';
import { useAuth } from '../util/queries/auth';

import Index from '../pages/Index';
import ForgotPassword from '../pages/ForgotPassword';
import BottomTabs from './BottomTabs';

import UpdateTaskScreen from '../pages/UpdateTaskScreen';
import { MyEvaluation } from '../pages/MyEvaluation';
import { Settings } from '../pages/Settings';
import { TimeLogHistory } from '../pages/TimeLogHistory';
import TimeLogDetails from '../pages/TimeLogDetails';
import Notifications from '../pages/Notifications';
import OfflineShiftDetails from '../pages/OfflineShiftDetails';
import UploadRulesScreen from '../pages/UploadRulesScreen';

export type RootStackParamList = {
  Login: undefined;
  ForgotPassword: undefined;
  Main: undefined;
  UpdateTask: {
    timeLogId: number | null;
    offline?: boolean;
    session?: 'morning' | 'afternoon';
  };
  OfflineShiftDetails: { shiftId: string };
  MyEvaluation: undefined;
  Settings: undefined;
  TimeLogHistory: undefined;
  TimeLogDetails: { timeLogId: number };
  Notifications: undefined;
  UploadRules: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function RootNavigator() {
  const { data: userToken, isLoading } = useAuth();

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-blue-700">
        <ActivityIndicator size="large" color="#ffffff" />
      </View>
    );
  }

  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {userToken ? (
          <Stack.Group>
            <Stack.Screen name="Main" component={BottomTabs} />
            <Stack.Screen
              name="UpdateTask"
              component={UpdateTaskScreen}
              options={{ presentation: 'modal' }}
            />
            <Stack.Screen
              name="MyEvaluation"
              component={MyEvaluation}
              options={{ presentation: 'modal' }}
            />
            <Stack.Screen
              name="Settings"
              component={Settings}
              options={{ presentation: 'modal' }}
            />
            <Stack.Screen
              name="TimeLogHistory"
              component={TimeLogHistory}
              options={{ presentation: 'card' }}
            />
            <Stack.Screen
              name="TimeLogDetails"
              component={TimeLogDetails}
              options={{ presentation: 'card' }}
            />
            <Stack.Screen
              name="OfflineShiftDetails"
              component={OfflineShiftDetails}
            />
            <Stack.Screen
              name="Notifications"
              component={Notifications}
              options={{ presentation: 'card' }}
            />
            <Stack.Screen
              name="UploadRules"
              component={UploadRulesScreen}
              options={{ presentation: 'card' }}
            />
          </Stack.Group>
        ) : (
          <Stack.Group>
            <Stack.Screen name="Login" component={Index} />
            <Stack.Screen name="ForgotPassword" component={ForgotPassword} />
          </Stack.Group>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
