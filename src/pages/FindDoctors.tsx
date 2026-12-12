import { useState, useEffect, useRef, useCallback } from 'react';
import { MapPin, Phone, Navigation, Search, Filter, Loader } from 'lucide-react';
import { motion } from 'framer-motion';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useGoogleMapsScript } from '../hooks/useGoogleMapsScript';
import { useLanguage } from '../contexts/LanguageContext';
import { getTranslation } from '../utils/translations';
import { nearbyPlaces } from '../services/api';

interface Doctor {
  id: string;
  name: string;
  address: string;
  phone?: string;
  rating?: number;
  lat: number;
  lng: number;
}

interface NearbyPlaceItem {
  place_id?: string;
  name?: string;
  vicinity?: string;
  formatted_phone_number?: string;
  rating?: number;
  geometry?: {
    location?: {
      lat?: number;
      lng?: number;
    };
  };
}

const DEFAULT_LOCATION = { lat: 28.6756, lng: 77.5024 };

const FindDoctors = () => {
  const { language } = useLanguage();
  const { isLoaded: isGoogleMapsLoaded, loadError: googleLoadError } = useGoogleMapsScript();
  const useGoogleMaps = isGoogleMapsLoaded && !googleLoadError && typeof window.google !== 'undefined' && !!window.google.maps;

  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [selectedDoctor, setSelectedDoctor] = useState<Doctor | null>(null);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [searchRadius, setSearchRadius] = useState(5000);
  const [specialization, setSpecialization] = useState('doctor');
  const [isLoading, setIsLoading] = useState(false);
  const [searchError, setSearchError] = useState('');

  const mapRef = useRef<HTMLDivElement>(null);
  const googleMapRef = useRef<google.maps.Map | null>(null);
  const googleMarkersRef = useRef<google.maps.Marker[]>([]);
  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletMarkersRef = useRef<L.CircleMarker[]>([]);

  const specializations = [
    { value: 'doctor', labelKey: 'doctors.allDoctors' },
    { value: 'hospital', labelKey: 'doctors.hospitals' },
    { value: 'clinic', labelKey: 'doctors.clinics' },
    { value: 'pharmacy', labelKey: 'doctors.pharmacies' },
  ];

  const radiusOptions = [
    { value: 2000, label: '2 km' },
    { value: 5000, label: '5 km' },
    { value: 10000, label: '10 km' },
    { value: 20000, label: '20 km' },
  ];

  useEffect(() => {
    if (navigator.geolocation) {
      setIsLoading(true);
      navigator.geolocation.getCurrentPosition(
        (position) => {
          setUserLocation({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          });
          setIsLoading(false);
        },
        () => {
          setUserLocation(DEFAULT_LOCATION);
          setIsLoading(false);
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
      );
    } else {
      setUserLocation(DEFAULT_LOCATION);
    }
  }, []);

  const clearMarkers = useCallback(() => {
    googleMarkersRef.current.forEach((marker) => marker.setMap(null));
    googleMarkersRef.current = [];
    leafletMarkersRef.current.forEach((marker) => marker.remove());
    leafletMarkersRef.current = [];
  }, []);

  const addMarkers = useCallback(
    (doctorList: Doctor[]) => {
      if (useGoogleMaps && googleMapRef.current) {
        doctorList.forEach((doctor) => {
          const marker = new google.maps.Marker({
            position: { lat: doctor.lat, lng: doctor.lng },
            map: googleMapRef.current!,
            title: doctor.name,
            icon: {
              path: google.maps.SymbolPath.CIRCLE,
              scale: 8,
              fillColor: '#EF4444',
              fillOpacity: 1,
              strokeColor: '#ffffff',
              strokeWeight: 2,
            },
          });
          marker.addListener('click', () => {
            setSelectedDoctor(doctor);
            googleMapRef.current?.panTo({ lat: doctor.lat, lng: doctor.lng });
          });
          googleMarkersRef.current.push(marker);
        });
      } else if (leafletMapRef.current) {
        doctorList.forEach((doctor) => {
          const marker = L.circleMarker([doctor.lat, doctor.lng], {
            radius: 8,
            fillColor: '#EF4444',
            color: '#ffffff',
            weight: 2,
            opacity: 1,
            fillOpacity: 0.9,
          })
            .addTo(leafletMapRef.current!)
            .bindPopup(`<strong>${doctor.name}</strong><br/>${doctor.address}`);
          marker.on('click', () => {
            setSelectedDoctor(doctor);
            leafletMapRef.current?.panTo([doctor.lat, doctor.lng]);
          });
          leafletMarkersRef.current.push(marker);
        });
      }
    },
    [useGoogleMaps]
  );

  const searchNearbyDoctors = useCallback(async () => {
    if (!userLocation) return;

    setIsLoading(true);
    setSearchError('');
    clearMarkers();

    if (useGoogleMaps && googleMapRef.current) {
      const service = new google.maps.places.PlacesService(googleMapRef.current);
      const validType = ['doctor', 'hospital', 'pharmacy'].includes(specialization)
        ? (specialization as 'doctor' | 'hospital' | 'pharmacy')
        : undefined;
      const request: google.maps.places.PlaceSearchRequest = {
        location: userLocation,
        radius: searchRadius,
        type: validType,
        keyword: specialization === 'clinic' ? 'clinic' : undefined,
      };

      service.nearbySearch(request, (results, status) => {
        if (status === google.maps.places.PlacesServiceStatus.OK && results) {
          const list: Doctor[] = results.slice(0, 20).map((place) => ({
            id: place.place_id || `${place.name}_${Math.random()}`,
            name: place.name || 'Healthcare Facility',
            address: place.vicinity || '',
            rating: place.rating,
            lat: place.geometry?.location?.lat() || 0,
            lng: place.geometry?.location?.lng() || 0,
          }));
          setDoctors(list);
          addMarkers(list);
        } else {
          setDoctors([]);
        }
        setIsLoading(false);
      });
      return;
    }

    try {
      const data = (await nearbyPlaces({
        lat: userLocation.lat,
        lng: userLocation.lng,
        radius: searchRadius,
        type: specialization,
      })) as { results?: NearbyPlaceItem[] };

      const list: Doctor[] = (data.results || [])
        .map((place, idx) => ({
          id: place.place_id || `osm_${idx}`,
          name: place.name || 'Healthcare Facility',
          address: place.vicinity || 'Address not listed',
          phone: place.formatted_phone_number,
          rating: place.rating,
          lat: place.geometry?.location?.lat || 0,
          lng: place.geometry?.location?.lng || 0,
        }))
        .filter((d) => d.lat !== 0 && d.lng !== 0);

      setDoctors(list);
      addMarkers(list);
    } catch (err) {
      console.error('Nearby places lookup failed:', err);
      setSearchError('Unable to fetch nearby facilities right now. Please try again.');
      setDoctors([]);
    } finally {
      setIsLoading(false);
    }
  }, [userLocation, useGoogleMaps, searchRadius, specialization, clearMarkers, addMarkers]);

  useEffect(() => {
    if (!mapRef.current || !userLocation) return;

    if (useGoogleMaps) {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
      if (!googleMapRef.current) {
        const map = new google.maps.Map(mapRef.current, {
          center: userLocation,
          zoom: 14,
          styles: [
            {
              featureType: 'poi.medical',
              elementType: 'geometry',
              stylers: [{ color: '#fce8e8' }],
            },
          ],
        });
        googleMapRef.current = map;
        new google.maps.Marker({
          position: userLocation,
          map,
          title: 'Your Location',
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 10,
            fillColor: '#4F46E5',
            fillOpacity: 1,
            strokeColor: '#ffffff',
            strokeWeight: 2,
          },
        });
      }
    } else if (!leafletMapRef.current) {
      const map = L.map(mapRef.current).setView([userLocation.lat, userLocation.lng], 13);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map);

      L.circleMarker([userLocation.lat, userLocation.lng], {
        radius: 10,
        fillColor: '#4F46E5',
        color: '#ffffff',
        weight: 2,
        opacity: 1,
        fillOpacity: 1,
      })
        .addTo(map)
        .bindPopup('Your Location');

      leafletMapRef.current = map;
    }

    searchNearbyDoctors();
  }, [userLocation, useGoogleMaps, searchNearbyDoctors]);

  useEffect(() => {
    return () => {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
    };
  }, []);

  const handleDoctorSelect = (doctor: Doctor) => {
    setSelectedDoctor(doctor);
    if (useGoogleMaps && googleMapRef.current) {
      googleMapRef.current.panTo({ lat: doctor.lat, lng: doctor.lng });
      googleMapRef.current.setZoom(16);
    } else if (leafletMapRef.current) {
      leafletMapRef.current.setView([doctor.lat, doctor.lng], 16);
    }
  };

  const getDirections = (doctor: Doctor) => {
    const url = `https://www.google.com/maps/dir/?api=1&origin=${userLocation?.lat},${userLocation?.lng}&destination=${doctor.lat},${doctor.lng}`;
    window.open(url, '_blank');
  };

  const callDoctor = (phone: string) => {
    window.location.href = `tel:${phone}`;
  };

  if (!userLocation) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <Loader className="h-12 w-12 text-blue-600 animate-spin mx-auto mb-4" />
          <p className="text-gray-600">Detecting your location...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
          <div className="text-center mb-8">
            <h1 className="text-4xl font-bold text-gray-900 mb-4">
              {getTranslation(language, 'doctors.title')}
            </h1>
            <p className="text-xl text-gray-600">{getTranslation(language, 'doctors.subtitle')}</p>
          </div>

          <div className="bg-white rounded-xl shadow-lg p-6 mb-6">
            <div className="flex flex-col md:flex-row gap-4 mb-2">
              <div className="flex-1">
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  <Filter className="inline h-4 w-4 mr-1" />
                  {getTranslation(language, 'doctors.specialization')}
                </label>
                <select
                  value={specialization}
                  onChange={(e) => setSpecialization(e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                >
                  {specializations.map((spec) => (
                    <option key={spec.value} value={spec.value}>
                      {getTranslation(language, spec.labelKey)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex-1">
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  <Navigation className="inline h-4 w-4 mr-1" />
                  {getTranslation(language, 'doctors.searchRadius')}
                </label>
                <select
                  value={searchRadius}
                  onChange={(e) => setSearchRadius(Number(e.target.value))}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                >
                  {radiusOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end">
                <button
                  onClick={searchNearbyDoctors}
                  disabled={isLoading}
                  className="w-full md:w-auto bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700 transition-colors disabled:bg-gray-400 flex items-center justify-center"
                >
                  <Search className="h-4 w-4 mr-2" />
                  {isLoading ? getTranslation(language, 'doctors.searching') : getTranslation(language, 'common.search')}
                </button>
              </div>
            </div>
            {!useGoogleMaps && (
              <p className="text-xs text-gray-500 mt-2">
                Powered by OpenStreetMap (set <code>VITE_GOOGLE_MAPS_API_KEY</code> to switch to Google Maps).
              </p>
            )}
            {searchError && <p className="text-sm text-red-600 mt-2">{searchError}</p>}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2">
              <div className="bg-white rounded-xl shadow-lg overflow-hidden">
                <div ref={mapRef} className="w-full h-[600px]" style={{ minHeight: '600px' }} />
              </div>
            </div>

            <div className="lg:col-span-1">
              <div className="bg-white rounded-xl shadow-lg p-6 max-h-[600px] overflow-y-auto">
                <h2 className="text-xl font-bold text-gray-900 mb-4">
                  {getTranslation(language, 'doctors.nearbyLocations')} ({doctors.length})
                </h2>

                {doctors.length === 0 && !isLoading && (
                  <p className="text-gray-500 text-center py-8">
                    {getTranslation(language, 'doctors.noResults')}
                  </p>
                )}

                <div className="space-y-4">
                  {doctors.map((doctor) => (
                    <motion.div
                      key={doctor.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className={`border rounded-lg p-4 cursor-pointer transition-all ${
                        selectedDoctor?.id === doctor.id
                          ? 'border-blue-500 bg-blue-50'
                          : 'border-gray-200 hover:border-blue-300'
                      }`}
                      onClick={() => handleDoctorSelect(doctor)}
                    >
                      <h3 className="font-semibold text-gray-900 mb-2">{doctor.name}</h3>

                      <div className="flex items-start text-sm text-gray-600 mb-2">
                        <MapPin className="h-4 w-4 mr-1 mt-0.5 flex-shrink-0" />
                        <span>
                          <strong>{getTranslation(language, 'doctors.address')}:</strong> {doctor.address}
                        </span>
                      </div>

                      {doctor.rating && (
                        <div className="text-sm text-gray-600 mb-3">
                          {getTranslation(language, 'doctors.rating')}: {doctor.rating} ⭐
                        </div>
                      )}

                      <div className="flex gap-2">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            getDirections(doctor);
                          }}
                          className="flex-1 bg-blue-600 text-white px-3 py-2 rounded-lg text-sm hover:bg-blue-700 transition-colors flex items-center justify-center"
                        >
                          <Navigation className="h-3 w-3 mr-1" />
                          {getTranslation(language, 'doctors.getDirections')}
                        </button>

                        {doctor.phone && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              callDoctor(doctor.phone!);
                            }}
                            className="flex-1 bg-green-600 text-white px-3 py-2 rounded-lg text-sm hover:bg-green-700 transition-colors flex items-center justify-center"
                          >
                            <Phone className="h-3 w-3 mr-1" />
                            {getTranslation(language, 'doctors.call')}
                          </button>
                        )}
                      </div>
                    </motion.div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
};

export default FindDoctors;
