import { useMemo, useState } from "react";
import {
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  FormGroup,
  Menu,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import FilterListRoundedIcon from "@mui/icons-material/FilterListRounded";
import {
  DEFAULT_BANNER_FILTERS,
  countActiveBannerFilters,
  getKilometerBounds,
  getMissionCountBounds,
  PRESET_MAXIMUM_KILOMETER_FILTERS,
  PRESET_MISSION_COUNT_FILTERS,
} from "../bannerFilters";
import { t, tk } from "../i18n";

const offlineFilterOption = {
  key: "showOfflineBanners",
  label: tk("Show offline banners"),
};

const listStateFilterOptions = [
  {
    key: "showHiddenBanners",
    label: tk("Show hidden banners"),
    helperText: tk("To do and Done markers can't be shown."),
  },
  {
    key: "hideDoneBanners",
    hideLabel: tk("Hide done banners"),
    showLabel: tk("Show done banners"),
    helperText: tk("Can't be combined with Show hidden banners."),
  },
];

const todoListFilterOption = {
  key: "showTodoBannersOnly",
  label: tk("Only to do banners"),
  helperText: tk("Can't be combined with Show hidden banners or Show done banners."),
};

const LIST_STATE_FILTER_KEYS = [
  "showHiddenBanners",
  "showTodoBannersOnly",
  "hideDoneBanners",
];

function sanitizeMissionInput(value) {
  return value.replace(/[^0-9]/g, "");
}

function sanitizeKilometerInput(value) {
  const cleanedValue = value.replace(",", ".").replace(/[^0-9.]/g, "");
  const [wholeValue, ...decimalParts] = cleanedValue.split(".");

  if (decimalParts.length === 0) {
    return wholeValue;
  }

  return `${wholeValue}.${decimalParts.join("")}`;
}

export default function BannerFilterButton({
  filters = DEFAULT_BANNER_FILTERS,
  onChange,
  variant = "outlined",
  color = "inherit",
  size = "small",
  sx,
  labelSx,
  showMinimumMissionsFilter = false,
  showKilometerFilter = false,
  showTodoListFilter = false,
  showListStateFilters = true,
  doneBannersFilterMode = "hide",
}) {
  const [anchorEl, setAnchorEl] = useState(null);
  const visibleFilterOptions = useMemo(
    () => [
      offlineFilterOption,
      ...(showListStateFilters
        ? [
            listStateFilterOptions[0],
            ...(showTodoListFilter ? [todoListFilterOption] : []),
            listStateFilterOptions[1],
          ]
        : []),
    ],
    [showListStateFilters, showTodoListFilter]
  );
  const mutuallyExclusiveFilterKeys = useMemo(
    () =>
      visibleFilterOptions
        .map((option) => option.key)
        .filter((key) => LIST_STATE_FILTER_KEYS.includes(key)),
    [visibleFilterOptions]
  );
  const activeFilterCount = useMemo(
    () => countActiveBannerFilters(filters, { doneBannersFilterMode }),
    [doneBannersFilterMode, filters]
  );
  const isFilterOptionChecked = (option) => {
    if (
      option.key === "hideDoneBanners" &&
      doneBannersFilterMode === "show"
    ) {
      return filters?.hideDoneBanners === false;
    }

    return Boolean(filters?.[option.key]);
  };
  const hasExclusiveFilterEnabled = mutuallyExclusiveFilterKeys.some((key) =>
    isFilterOptionChecked({ key })
  );
  const { minimumMissions } = getMissionCountBounds(filters);
  const presetMinimumMissions = Number(filters?.minimumMissions) || 0;
  const isCustomMissionFilter =
    filters?.missionCountFilterMode === "custom" ||
    !PRESET_MISSION_COUNT_FILTERS.includes(presetMinimumMissions);
  const missionToggleValue = isCustomMissionFilter
    ? "custom"
    : String(minimumMissions);
  const { maximumKilometers } = getKilometerBounds(filters);
  const hasMinimumKilometerInput =
    String(filters?.minimumKilometers ?? "") !== "";
  const hasMaximumKilometerInput =
    String(filters?.maximumKilometers ?? "") !== "";
  const isCustomKilometerFilter =
    filters?.kilometerFilterMode === "custom" ||
    hasMinimumKilometerInput ||
    (hasMaximumKilometerInput &&
      !PRESET_MAXIMUM_KILOMETER_FILTERS.includes(maximumKilometers));
  const kilometerToggleValue = isCustomKilometerFilter
    ? "custom"
    : hasMaximumKilometerInput
      ? String(maximumKilometers)
      : "any";
  const buttonLabel =
    activeFilterCount > 0
      ? t("Filters ({count})", { count: activeFilterCount })
      : t("Filters");

  return (
    <>
      <Button
        variant={variant}
        color={color}
        size={size}
        startIcon={<FilterListRoundedIcon />}
        aria-label={buttonLabel}
        onClick={(event) => setAnchorEl(event.currentTarget)}
        sx={sx}
      >
        <Box component="span" sx={labelSx}>
          {buttonLabel}
        </Box>
      </Button>
      <Menu
        anchorEl={anchorEl}
        open={Boolean(anchorEl)}
        onClose={() => setAnchorEl(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        transformOrigin={{ vertical: "top", horizontal: "left" }}
      >
        <Box sx={{ px: 2, py: 1.5, minWidth: 280 }}>
          <Typography
            variant="overline"
            sx={{ color: "text.secondary", letterSpacing: "0.12em" }}
          >
            {t("Banner Filters")}
          </Typography>
          <FormGroup sx={{ mt: 0.5 }}>
            {visibleFilterOptions.map((option) => {
              const isChecked = isFilterOptionChecked(option);
              const optionLabel =
                option.key === "hideDoneBanners"
                  ? option[
                      doneBannersFilterMode === "show"
                        ? "showLabel"
                        : "hideLabel"
                    ]
                  : option.label;

              return (
                <Box key={option.key}>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={isChecked}
                        disabled={
                          mutuallyExclusiveFilterKeys.includes(option.key) &&
                          !isChecked &&
                          hasExclusiveFilterEnabled
                        }
                        onChange={(event) => {
                          const nextFilters = {
                            ...filters,
                            [option.key]:
                              option.key === "hideDoneBanners" &&
                              doneBannersFilterMode === "show"
                                ? !event.target.checked
                                : event.target.checked,
                          };

                          if (
                            event.target.checked &&
                            option.key === "showHiddenBanners"
                          ) {
                            nextFilters.hideDoneBanners =
                              doneBannersFilterMode === "show";
                            nextFilters.showTodoBannersOnly = false;
                          }

                          if (
                            event.target.checked &&
                            option.key === "hideDoneBanners"
                          ) {
                            nextFilters.showHiddenBanners = false;
                            nextFilters.showTodoBannersOnly = false;
                          }

                          if (
                            event.target.checked &&
                            option.key === "showTodoBannersOnly"
                          ) {
                            nextFilters.showHiddenBanners = false;
                            nextFilters.hideDoneBanners = true;
                          }

                          onChange?.(nextFilters);
                        }}
                      />
                    }
                    label={t(optionLabel)}
                  />
                  {isChecked && option.helperText ? (
                    <Typography
                      variant="caption"
                      sx={{
                        display: "block",
                        ml: 4.5,
                        mt: -0.25,
                        mb: 0.5,
                        color: "text.secondary",
                        maxWidth: 220,
                      }}
                    >
                      {t(option.helperText)}
                    </Typography>
                  ) : null}
                </Box>
              );
            })}
          </FormGroup>

          {showKilometerFilter ? (
            <Box sx={{ mt: 1.5 }}>
              <Typography
                variant="overline"
                sx={{ color: "text.secondary", letterSpacing: "0.12em" }}
              >
                {t("Distance")}
              </Typography>
              <ToggleButtonGroup
                size="small"
                exclusive
                aria-label={t("Distance")}
                value={kilometerToggleValue}
                onChange={(_, nextValue) => {
                  if (nextValue === null) {
                    return;
                  }

                  if (nextValue === "custom") {
                    onChange?.({
                      ...filters,
                      kilometerFilterMode: "custom",
                    });
                    return;
                  }

                  onChange?.({
                    ...filters,
                    kilometerFilterMode: "preset",
                    minimumKilometers: "",
                    maximumKilometers: nextValue === "any" ? "" : nextValue,
                  });
                }}
                sx={{ mt: 0.75, display: "flex", flexWrap: "wrap" }}
              >
                <ToggleButton value="any">{t("Any")}</ToggleButton>
                {PRESET_MAXIMUM_KILOMETER_FILTERS.map((maximum) => (
                  <ToggleButton key={maximum} value={String(maximum)}>
                    {`< ${maximum} km`}
                  </ToggleButton>
                ))}
                <ToggleButton value="custom">{t("Custom")}</ToggleButton>
              </ToggleButtonGroup>

              {isCustomKilometerFilter ? (
                <>
                  <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
                    <TextField
                      label={t("Minimum km")}
                      size="small"
                      type="number"
                      value={filters?.minimumKilometers ?? ""}
                      onChange={(event) => {
                        onChange?.({
                          ...filters,
                          kilometerFilterMode: "custom",
                          minimumKilometers: sanitizeKilometerInput(
                            event.target.value
                          ),
                        });
                      }}
                      slotProps={{ htmlInput: { min: 0, step: 0.1, inputMode: "decimal" } }}
                      sx={{ width: 120 }}
                    />
                    <TextField
                      label={t("Maximum km")}
                      size="small"
                      type="number"
                      value={filters?.maximumKilometers ?? ""}
                      onChange={(event) => {
                        onChange?.({
                          ...filters,
                          kilometerFilterMode: "custom",
                          maximumKilometers: sanitizeKilometerInput(
                            event.target.value
                          ),
                        });
                      }}
                      slotProps={{ htmlInput: { min: 0, step: 0.1, inputMode: "decimal" } }}
                      sx={{ width: 120 }}
                    />
                  </Stack>
                  <Typography
                    variant="caption"
                    sx={{ display: "block", mt: 0.75, color: "text.secondary" }}
                  >
                    {t("Leave a field empty to remove that limit.")}
                  </Typography>
                </>
              ) : null}
            </Box>
          ) : null}

          {showMinimumMissionsFilter ? (
            <Box sx={{ mt: 1.5 }}>
              <Typography
                variant="overline"
                sx={{ color: "text.secondary", letterSpacing: "0.12em" }}
              >
                {t("Number of missions")}
              </Typography>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={missionToggleValue}
                onChange={(_, nextValue) => {
                  if (nextValue === null) {
                    return;
                  }

                  if (nextValue === "custom") {
                    onChange?.({
                      ...filters,
                      missionCountFilterMode: "custom",
                    });
                    return;
                  }

                  onChange?.({
                    ...filters,
                    missionCountFilterMode: "preset",
                    minimumMissions: Number(nextValue),
                  });
                }}
                sx={{ mt: 0.75, display: "flex", flexWrap: "wrap" }}
              >
                <ToggleButton value="0">{t("Any")}</ToggleButton>
                <ToggleButton value="6">6+</ToggleButton>
                <ToggleButton value="12">12+</ToggleButton>
                <ToggleButton value="18">18+</ToggleButton>
                <ToggleButton value="custom">{t("Custom")}</ToggleButton>
              </ToggleButtonGroup>

              {isCustomMissionFilter ? (
                <>
                  <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
                    <TextField
                      label={t("Minimum")}
                      size="small"
                      type="number"
                      value={filters?.customMinimumMissions ?? ""}
                      onChange={(event) => {
                        onChange?.({
                          ...filters,
                          missionCountFilterMode: "custom",
                          customMinimumMissions: sanitizeMissionInput(
                            event.target.value
                          ),
                        });
                      }}
                      slotProps={{ htmlInput: { min: 0, inputMode: "numeric" } }}
                      sx={{ width: 120 }}
                    />
                    <TextField
                      label={t("Maximum")}
                      size="small"
                      type="number"
                      value={filters?.customMaximumMissions ?? ""}
                      onChange={(event) => {
                        onChange?.({
                          ...filters,
                          missionCountFilterMode: "custom",
                          customMaximumMissions: sanitizeMissionInput(
                            event.target.value
                          ),
                        });
                      }}
                      slotProps={{ htmlInput: { min: 0, inputMode: "numeric" } }}
                      sx={{ width: 120 }}
                    />
                  </Stack>
                  <Typography
                    variant="caption"
                    sx={{ display: "block", mt: 0.75, color: "text.secondary" }}
                  >
                    {t("Leave a field empty to remove that limit.")}
                  </Typography>
                </>
              ) : null}
            </Box>
          ) : null}

        </Box>
      </Menu>
    </>
  );
}
