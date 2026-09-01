// src/reducers/DashboardReducer.js
import { STATUS } from "../constants/RequestStatus";

export const initialState = {
  requests: [],
  trackingData: [],
  stockData: [],
  notifications: [], // สำหรับ Notification Center
  filters: {
    search: "",
    hospital: "all",
    tab: STATUS.SUBMITTED, // Default Tab
    sortBy: "urgency",
    onlyHasDonor: false,
    onlyEmergency: false,
  },
  modals: {
    approveOpen: false,
    rejectOpen: false,
    donorOpen: false,
    updateStockOpen: false,
    minStockOpen: false,
    preferencesOpen: false,
    selectedRequest: null,
  }
};

export function dashboardReducer(state, action) {
  switch (action.type) {
    case 'SET_DATA':
      return { 
        ...state, 
        requests: action.payload.requests || [], 
        trackingData: action.payload.tracking || [], 
        stockData: action.payload.stocks || [] 
      };
    case 'SET_FILTER':
      return { ...state, filters: { ...state.filters, ...action.payload } };
    case 'OPEN_MODAL':
      return { 
        ...state, 
        modals: { 
          ...state.modals, 
          [action.modalName]: true, 
          selectedRequest: action.payload || state.modals.selectedRequest 
        } 
      };
    case 'CLOSE_MODAL':
      return { 
        ...state, 
        modals: { 
          ...state.modals, 
          [action.modalName]: false, 
          selectedRequest: action.modalName === 'approveOpen' || action.modalName === 'rejectOpen' ? null : state.modals.selectedRequest 
        } 
      };
    default:
      return state;
  }
}